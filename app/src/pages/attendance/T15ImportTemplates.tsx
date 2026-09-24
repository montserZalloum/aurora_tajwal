import { useMemo, useState } from 'react'
import {
  Archive,
  CheckCircle2,
  Download,
  FileCog,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  IMPORT_TEMPLATE_DATE_FORMATS,
  IMPORT_TEMPLATE_TARGET_FIELDS,
  IMPORT_TEMPLATE_TARGET_LABEL_AR,
  IMPORT_TEMPLATE_TIME_FORMATS,
  type CreateImportTemplateInput,
  type ImportTemplateDelimiter,
  type ImportTemplateFileType,
  type ImportTemplateMapping,
  type ImportTemplateRow,
  type ImportTemplateStateMapping,
  type ImportTemplateTargetField,
  type ImportTemplateVersionRow,
  type UpdateImportTemplateInput,
} from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import {
  useArchiveImportTemplate,
  useCreateImportTemplate,
  useDownloadImportTemplateSample,
  useImportTemplates,
  useInspectImportTemplateSample,
  useUpdateImportTemplate,
} from '../../api/import-templates'
import { ApiError } from '../../api/client'
import type { ScreenDef } from '../../nav/screens'
import { Page } from '../../ui/Page'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout, Card } from '../../ui/Card'
import { DataTable, type Col } from '../../ui/DataTable'
import { Field, Input, Select, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { fmtDateTime } from '../../lib/format'

type DateMode = 'combined' | 'separate'

type TemplateDraft = {
  name: string
  file_type: ImportTemplateFileType
  delimiter: ImportTemplateDelimiter
  has_header: boolean
  header_row: number
  sheet_name: string
  sheet_index: string
  date_mode: DateMode
  datetime_format: (typeof DATETIME_FORMATS)[number]
  date_format: (typeof IMPORT_TEMPLATE_DATE_FORMATS)[number]
  time_format: (typeof IMPORT_TEMPLATE_TIME_FORMATS)[number]
  mappings: ImportTemplateMapping[]
  state_mapping: ImportTemplateStateMapping[]
}

const DEFAULT_MAPPING: ImportTemplateMapping[] = [
  { source_column: 'Badge', target_field: 'raw_badge' },
  { source_column: 'Punch Time', target_field: 'punch_datetime' },
  { source_column: 'State', target_field: 'punch_state' },
]

const DEFAULT_STATE_MAPPING: ImportTemplateStateMapping[] = [
  { source_value: 'Check-In', target_state: 'check_in' },
  { source_value: 'Check-Out', target_state: 'check_out' },
]

const DATETIME_FORMATS = [
  'yyyy-MM-dd HH:mm',
  'yyyy-MM-dd HH:mm:ss',
  'dd/MM/yyyy HH:mm',
  'dd/MM/yyyy HH:mm:ss',
  'MM/dd/yyyy HH:mm',
  'MM/dd/yyyy HH:mm:ss',
  'yyyy/MM/dd HH:mm',
  'yyyy/MM/dd HH:mm:ss',
  'dd-MM-yyyy HH:mm',
  'dd-MM-yyyy HH:mm:ss',
  'yyyy-MM-dd hh:mm a',
  'dd/MM/yyyy hh:mm a',
] as const

const FILE_TYPE_LABEL: Record<ImportTemplateFileType, string> = {
  csv: 'CSV',
  xls: 'XLS',
  xlsx: 'XLSX',
}

const TARGET_OPTIONS = IMPORT_TEMPLATE_TARGET_FIELDS.map((target) => ({
  value: target,
  label: IMPORT_TEMPLATE_TARGET_LABEL_AR[target],
}))

function versionMode(version: ImportTemplateVersionRow): DateMode {
  return version.mappings.some((mapping) => mapping.target_field === 'punch_datetime') ? 'combined' : 'separate'
}

function draftFromVersion(template: ImportTemplateRow): TemplateDraft {
  const version = template.current_version
  return {
    name: template.name,
    file_type: version.file_type,
    delimiter: version.delimiter ?? ',',
    has_header: version.has_header,
    header_row: version.header_row,
    sheet_name: version.sheet_name ?? '',
    sheet_index: version.sheet_index === null ? '' : String(version.sheet_index),
    date_mode: versionMode(version),
    datetime_format: (version.datetime_format ?? DATETIME_FORMATS[0]) as TemplateDraft['datetime_format'],
    date_format: version.date_format ?? IMPORT_TEMPLATE_DATE_FORMATS[0],
    time_format: version.time_format ?? IMPORT_TEMPLATE_TIME_FORMATS[0],
    mappings: version.mappings.length ? version.mappings.map((mapping) => ({ ...mapping })) : DEFAULT_MAPPING,
    state_mapping: version.state_mapping.length ? version.state_mapping.map((mapping) => ({ ...mapping })) : DEFAULT_STATE_MAPPING,
  }
}

function newDraft(): TemplateDraft {
  return {
    name: '',
    file_type: 'csv',
    delimiter: ',',
    has_header: true,
    header_row: 1,
    sheet_name: '',
    sheet_index: '',
    date_mode: 'combined',
    datetime_format: DATETIME_FORMATS[0],
    date_format: IMPORT_TEMPLATE_DATE_FORMATS[0],
    time_format: IMPORT_TEMPLATE_TIME_FORMATS[0],
    mappings: DEFAULT_MAPPING.map((mapping) => ({ ...mapping })),
    state_mapping: DEFAULT_STATE_MAPPING.map((mapping) => ({ ...mapping })),
  }
}

function bodyFromDraft(draft: TemplateDraft): CreateImportTemplateInput {
  const workbook = draft.file_type === 'csv'
    ? {}
    : draft.sheet_name.trim()
      ? { sheet_name: draft.sheet_name.trim() }
      : draft.sheet_index.trim()
        ? { sheet_index: Number(draft.sheet_index) }
        : {}
  const dateTime = draft.date_mode === 'combined'
    ? { datetime_format: draft.datetime_format }
    : { date_format: draft.date_format, time_format: draft.time_format }
  return {
    name: draft.name.trim(),
    file_type: draft.file_type,
    ...(draft.file_type === 'csv' ? { delimiter: draft.delimiter } : {}),
    has_header: draft.has_header,
    header_row: draft.header_row,
    ...workbook,
    ...dateTime,
    mappings: draft.mappings.map((mapping) => ({ ...mapping, source_column: mapping.source_column.trim() })),
    state_mapping: draft.state_mapping
      .filter((mapping) => mapping.source_value.trim())
      .map((mapping) => ({ ...mapping, source_value: mapping.source_value.trim() })),
  }
}

function validateDraft(draft: TemplateDraft): string | null {
  if (!draft.name.trim()) return 'اسم القالب مطلوب'
  if (draft.file_type === 'csv' && !draft.delimiter) return 'الفاصل مطلوب لملف CSV'
  if (draft.file_type !== 'csv' && draft.sheet_name.trim() && draft.sheet_index.trim()) return 'اختر اسم الورقة أو رقمها، وليس الاثنين معاً'
  if (draft.file_type !== 'csv' && draft.sheet_index.trim() && !/^\d+$/.test(draft.sheet_index.trim())) return 'رقم الورقة يجب أن يكون رقماً صحيحاً'
  const mappings = draft.mappings.filter((mapping) => mapping.source_column.trim())
  const targets = mappings.map((mapping) => mapping.target_field)
  if (new Set(targets).size !== targets.length) return 'لا يمكن ربط حقل تاجوال أكثر من مرة'
  if (!targets.includes('raw_badge')) return 'اربط معرّف البطاقة / البصمة أولاً'
  if (!targets.includes('punch_state')) return 'اربط حالة البصمة أولاً'
  const combined = targets.includes('punch_datetime')
  const separate = targets.includes('punch_date') || targets.includes('punch_time')
  if (!combined && !(targets.includes('punch_date') && targets.includes('punch_time'))) return 'اربط التاريخ والوقت معاً أو اربط تاريخ ووقت البصمة'
  if (combined && separate) return 'لا يمكن الجمع بين عمود التاريخ والوقت الموحّد والحقول المنفصلة'
  if (draft.date_mode === 'combined' && !combined) return 'اختر ربط عمود التاريخ والوقت الموحّد مع «تاريخ ووقت البصمة»'
  if (draft.date_mode === 'separate' && !separate) return 'اختر ربط عمودي التاريخ والوقت مع حقلي «تاريخ البصمة» و«وقت البصمة»'
  if (!draft.state_mapping.some((mapping) => mapping.source_value.trim())) return 'أضف قيمة دخول أو خروج واحدة على الأقل'
  return null
}

function downloadBlob(blob: Blob, fileName: string): void {
  // jsdom and a few embedded webviews do not expose the object-URL API. The
  // download request has still completed successfully there; a browser with
  // the API takes the normal attachment path below.
  if (typeof URL.createObjectURL !== 'function') return
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function mappingSummary(version: ImportTemplateVersionRow): string {
  const labels = version.mappings.length > 0
    ? version.mappings.map((mapping) => IMPORT_TEMPLATE_TARGET_LABEL_AR[mapping.target_field])
    : version.reader_mode === 'filo'
      ? ['معرّف البطاقة', 'التاريخ', 'وقت الدخول/الخروج', 'القسم']
      : ['التاريخ', 'الوقت', 'حالة البصمة', 'الرقم التسلسلي للجهاز']
  return labels
    .slice(0, 4)
    .join('، ') + (version.mappings.length > 4 ? '…' : '')
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.messageAr || error.messageEn || fallback) : fallback
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const meQuery = useMe()
  const canManage = meQuery.data?.permissions.includes('attendance.import_template.manage') === true
  const templatesQuery = useImportTemplates({ include_archived: true })
  const create = useCreateImportTemplate()
  const update = useUpdateImportTemplate()
  const archive = useArchiveImportTemplate()
  const download = useDownloadImportTemplateSample()
  const inspect = useInspectImportTemplateSample()
  const [showArchived, setShowArchived] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<ImportTemplateRow | null>(null)
  const [draft, setDraft] = useState<TemplateDraft>(() => newDraft())
  const [editorError, setEditorError] = useState<string | null>(null)
  const [sampleColumns, setSampleColumns] = useState<string[]>([])
  const [sampleValues, setSampleValues] = useState<Record<string, string[]>>({})

  const templates = useMemo(() => {
    const rows = templatesQuery.data?.rows ?? []
    return rows.filter((template) => showArchived || template.status === 'active')
  }, [showArchived, templatesQuery.data?.rows])

  function openCreate() {
    setEditing(null)
    setDraft(newDraft())
    setSampleColumns([])
    setSampleValues({})
    setEditorError(null)
    setEditorOpen(true)
  }

  function openEdit(template: ImportTemplateRow) {
    if (template.is_system || !canManage) return
    setEditing(template)
    setDraft(draftFromVersion(template))
    setSampleColumns([])
    setSampleValues({})
    setEditorError(null)
    setEditorOpen(true)
  }

  function setDraftValue<K extends keyof TemplateDraft>(key: K, value: TemplateDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  function addMapping() {
    setDraft((current) => ({
      ...current,
      mappings: [...current.mappings, { source_column: '', target_field: 'device_serial' }],
    }))
  }

  function removeMapping(index: number) {
    setDraft((current) => ({ ...current, mappings: current.mappings.filter((_, i) => i !== index) }))
  }

  function updateMapping(index: number, patch: Partial<ImportTemplateMapping>) {
    setDraft((current) => ({
      ...current,
      mappings: current.mappings.map((mapping, i) => i === index ? { ...mapping, ...patch } : mapping),
    }))
  }

  function addStateMapping() {
    setDraft((current) => ({
      ...current,
      state_mapping: [...current.state_mapping, { source_value: '', target_state: 'check_in' }],
    }))
  }

  function removeStateMapping(index: number) {
    setDraft((current) => ({ ...current, state_mapping: current.state_mapping.filter((_, i) => i !== index) }))
  }

  function updateStateMapping(index: number, patch: Partial<ImportTemplateStateMapping>) {
    setDraft((current) => ({
      ...current,
      state_mapping: current.state_mapping.map((mapping, i) => i === index ? { ...mapping, ...patch } : mapping),
    }))
  }

  function inspectSample(file: File | undefined) {
    if (!file) return
    setEditorError(null)
    inspect.mutate({
      file,
      file_type: draft.file_type,
      delimiter: draft.file_type === 'csv' ? draft.delimiter : undefined,
      has_header: draft.has_header,
      header_row: draft.header_row,
      sheet_name: draft.file_type === 'csv' || !draft.sheet_name.trim() ? undefined : draft.sheet_name.trim(),
      sheet_index: draft.file_type === 'csv' || !draft.sheet_index.trim() ? undefined : Number(draft.sheet_index),
    }, {
      onSuccess: (result) => {
        setSampleColumns(result.columns.map((column) => column.source_column))
        setSampleValues(Object.fromEntries(result.columns.map((column) => [column.source_column, column.sample_values])))
      },
      onError: (error) => setEditorError(errorText(error, 'تعذّر قراءة ملف العينة')),
    })
  }

  function saveEditor() {
    const validation = validateDraft(draft)
    if (validation) {
      setEditorError(validation)
      return
    }
    setEditorError(null)
    const body = bodyFromDraft(draft)
    if (editing) {
      update.mutate({ id: editing.id, body: body as UpdateImportTemplateInput }, {
        onSuccess: () => {
          setEditorOpen(false)
          setEditing(null)
        },
        onError: (error) => setEditorError(errorText(error, 'تعذّر حفظ الإصدار الجديد')),
      })
    } else {
      create.mutate(body, {
        onSuccess: () => setEditorOpen(false),
        onError: (error) => setEditorError(errorText(error, 'تعذّر إنشاء القالب')),
      })
    }
  }

  function downloadSample(template: ImportTemplateRow) {
    download.mutate(template.id, {
      onSuccess: (file) => downloadBlob(file.blob, file.fileName ?? `${template.name}.${template.current_version.file_type}`),
    })
  }

  function archiveTemplate(template: ImportTemplateRow) {
    if (!canManage || template.is_system) return
    archive.mutate({ id: template.id, body: { reason: 'أرشفة من شاشة إدارة قوالب الاستيراد' } })
  }

  const listError = templatesQuery.isError ? errorText(templatesQuery.error, 'تعذّر تحميل قوالب الاستيراد') : null
  const mutationError = archive.isError ? errorText(archive.error, 'تعذّرت أرشفة القالب') : null
  const busy = create.isPending || update.isPending
  const sourceOptions = Array.from(new Set([
    ...sampleColumns,
    ...draft.mappings.map((mapping) => mapping.source_column).filter(Boolean),
  ]))

  const cols: Col<ImportTemplateRow>[] = [
    { key: 'name', header: 'القالب', sticky: true, render: (template) => <span className="font-bold text-slate-800">{template.name}</span> },
    { key: 'kind', header: 'النوع', render: (template) => <Badge tone={template.is_system ? 'purple' : 'blue'}>{template.is_system ? 'نظامي' : 'مخصص'}</Badge> },
    { key: 'status', header: 'الحالة', render: (template) => <Badge tone={template.status === 'active' ? 'emerald' : 'slate'}>{template.status === 'active' ? 'نشط' : 'مؤرشف'}</Badge> },
    { key: 'file', header: 'الملف', render: (template) => <Badge tone="slate" mono>{FILE_TYPE_LABEL[template.current_version.file_type]}</Badge> },
    { key: 'version', header: 'الإصدار', numeric: true, render: (template) => <span className="num font-bold">v{template.current_version.version_no}</span> },
    { key: 'mapping', header: 'الربط', render: (template) => <span className="text-[10px] text-slate-600">{mappingSummary(template.current_version)}</span> },
    { key: 'updated', header: 'آخر تحديث', render: (template) => <span className="num text-[10px] text-slate-500">{fmtDateTime(template.updated_at)}</span> },
    {
      key: 'actions', header: 'الإجراءات', align: 'center', render: (template) => (
        <div className="flex items-center justify-center gap-1.5">
          <Button variant="secondary" icon={<Download className="w-3 h-3" />} onClick={() => downloadSample(template)} disabled={download.isPending}>تنزيل نموذج</Button>
          {canManage && !template.is_system && template.status === 'active' && <Button variant="secondary" onClick={() => openEdit(template)}>تعديل</Button>}
          {canManage && !template.is_system && template.status === 'active' && <Button variant="danger" icon={<Archive className="w-3 h-3" />} onClick={() => archiveTemplate(template)}>أرشفة</Button>}
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileCog className="w-4 h-4" />}
      actions={canManage ? <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openCreate}>قالب جديد</Button> : undefined}
      toolbar={<Checkbox checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} label="عرض القوالب المؤرشفة" />}
    >
      {listError && <Callout tone="red" title="تعذّر تحميل القوالب">{listError}</Callout>}
      {mutationError && <Callout tone="red" title="تعذّر تنفيذ الإجراء">{mutationError}</Callout>}
      {templatesQuery.isPending ? (
        <Callout tone="slate" title="جارٍ تحميل القوالب…">—</Callout>
      ) : (
        <Card title="قوالب الاستيراد" icon={<FileSpreadsheet className="w-3.5 h-3.5" />} dense>
          <DataTable cols={cols} rows={templates} rowKey={(template) => template.id} empty="لا توجد قوالب مطابقة" />
        </Card>
      )}

      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? `تعديل القالب — إصدار جديد` : 'قالب استيراد جديد'}
        icon={<FileCog className="w-4 h-4" />}
        width="max-w-5xl"
        footer={<><Button variant="secondary" onClick={() => setEditorOpen(false)}>إلغاء</Button><Button variant="primary" onClick={saveEditor} disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ القالب'}</Button></>}
      >
        {editorError && <Callout tone="red" title="راجع إعدادات القالب">{editorError}</Callout>}
        {editing && <Callout tone="blue" icon={<RefreshCw className="w-3.5 h-3.5" />}>الحفظ ينشئ إصداراً جديداً؛ الدفعات السابقة تبقى على إصدارها.</Callout>}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="اسم القالب" required><Input value={draft.name} onChange={(event) => setDraftValue('name', event.target.value)} /></Field>
          <Field label="نوع الملف" required>
            <Select value={draft.file_type} onChange={(event) => setDraftValue('file_type', event.target.value as ImportTemplateFileType)}>
              {(Object.keys(FILE_TYPE_LABEL) as ImportTemplateFileType[]).map((type) => <option key={type} value={type}>{FILE_TYPE_LABEL[type]}</option>)}
            </Select>
          </Field>
          {draft.file_type === 'csv' && <Field label="الفاصل" required><Select value={draft.delimiter} onChange={(event) => setDraftValue('delimiter', event.target.value as ImportTemplateDelimiter)}><option value=",">فاصلة (,)</option><option value=";">فاصلة منقوطة (;)</option><option value="\t">علامة تبويب</option><option value="|">خط عمودي (|)</option></Select></Field>}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="صف العناوين"><Input type="number" min={1} max={100} value={draft.header_row} onChange={(event) => setDraftValue('header_row', Number(event.target.value) || 1)} /></Field>
          <Field label="العناوين"><Checkbox checked={draft.has_header} onChange={(event) => setDraftValue('has_header', event.target.checked)} label="الملف يحتوي صف عناوين" /></Field>
          {draft.file_type !== 'csv' && <Field label="اسم الورقة أو رقمها" hint="اتركهما فارغين لاستخدام الورقة الأولى"><div className="flex gap-2"><Input placeholder="اسم الورقة" value={draft.sheet_name} onChange={(event) => { setDraftValue('sheet_name', event.target.value); if (event.target.value) setDraftValue('sheet_index', '') }} /><Input numeric placeholder="رقم الورقة" value={draft.sheet_index} onChange={(event) => { setDraftValue('sheet_index', event.target.value); if (event.target.value) setDraftValue('sheet_name', '') }} /></div></Field>}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="طريقة التاريخ والوقت" required><Select value={draft.date_mode} onChange={(event) => setDraftValue('date_mode', event.target.value as DateMode)}><option value="combined">عمود تاريخ ووقت موحّد</option><option value="separate">تاريخ ووقت في عمودين</option></Select></Field>
          {draft.date_mode === 'combined' ? (
            <Field label="صيغة التاريخ والوقت" required><Select value={draft.datetime_format} onChange={(event) => setDraftValue('datetime_format', event.target.value as TemplateDraft['datetime_format'])}>{DATETIME_FORMATS.map((format) => <option key={format} value={format}>{format}</option>)}</Select></Field>
          ) : <><Field label="صيغة التاريخ" required><Select value={draft.date_format} onChange={(event) => setDraftValue('date_format', event.target.value as TemplateDraft['date_format'])}>{IMPORT_TEMPLATE_DATE_FORMATS.map((format) => <option key={format} value={format}>{format}</option>)}</Select></Field><Field label="صيغة الوقت" required><Select value={draft.time_format} onChange={(event) => setDraftValue('time_format', event.target.value as TemplateDraft['time_format'])}>{IMPORT_TEMPLATE_TIME_FORMATS.map((format) => <option key={format} value={format}>{format}</option>)}</Select></Field></>}
        </div>

        <Card title="اكتشاف أعمدة العينة" icon={<UploadCloud className="w-3.5 h-3.5" />} dense>
          <div className="flex items-center gap-2 flex-wrap">
            <input type="file" accept={draft.file_type === 'csv' ? '.csv' : `.${draft.file_type}`} onChange={(event) => inspectSample(event.target.files?.[0])} className="fld max-w-sm" />
            {inspect.isPending && <span className="text-[10px] text-slate-500">جارٍ قراءة العينة…</span>}
            {sampleColumns.length > 0 && <Badge tone="emerald" dot>تم اكتشاف {sampleColumns.length} عمود</Badge>}
          </div>
          {sampleColumns.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{sampleColumns.map((column) => <Badge key={column} tone="slate" mono>{column}{sampleValues[column]?.[0] ? ` · ${sampleValues[column][0]}` : ''}</Badge>)}</div>}
          <p className="text-[10px] text-slate-500 mt-2">تُرسل العينة إلى نقطة فحص مؤقتة لقراءة العناوين والصفوف الأولى؛ لا تُنشئ دفعة حضور.</p>
        </Card>

        <Card title="الربط المرئي: عمود المصدر ← حقل تاجوال" icon={<FileCog className="w-3.5 h-3.5" />} dense>
          <div className="space-y-2">
            {draft.mappings.map((mapping, index) => (
              <div key={`${index}-${mapping.target_field}`} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <Field label={index === 0 ? 'عمود المصدر' : undefined} required><><Input list={`source-columns-${index}`} value={mapping.source_column} onChange={(event) => updateMapping(index, { source_column: event.target.value })} placeholder="اكتب اسم العمود أو اختره" /><datalist id={`source-columns-${index}`}>{sourceOptions.map((column) => <option key={column} value={column}>{column}</option>)}</datalist></></Field>
                <Field label={index === 0 ? 'حقل تاجوال' : undefined} required><Select value={mapping.target_field} onChange={(event) => updateMapping(index, { target_field: event.target.value as ImportTemplateTargetField })}>{TARGET_OPTIONS.map((target) => <option key={target.value} value={target.value}>{target.label}{target.value === 'employee_number' ? ' — لا يُستخدم لمطابقة الموظف' : ''}</option>)}</Select></Field>
                <Button variant="ghost" aria-label="حذف الربط" onClick={() => removeMapping(index)} icon={<X className="w-3.5 h-3.5" />} />
              </div>
            ))}
            <Button variant="secondary" onClick={addMapping} icon={<Plus className="w-3 h-3" />}>إضافة ربط</Button>
          </div>
          <p className="text-[10px] text-slate-500 mt-2">الحقول المرجعية مثل رقم الموظف والقسم تُحفظ في دليل المصدر فقط ولا تدخل في مطابقة الهوية.</p>
        </Card>

        <Card title="قيم حالة البصمة" icon={<CheckCircle2 className="w-3.5 h-3.5" />} dense>
          <div className="space-y-2">
            {draft.state_mapping.map((mapping, index) => (
              <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <Field label={index === 0 ? 'القيمة في الملف' : undefined} required><Input value={mapping.source_value} onChange={(event) => updateStateMapping(index, { source_value: event.target.value })} placeholder="Check-In" /></Field>
                <Field label={index === 0 ? 'تُفسَّر كـ' : undefined} required><Select value={mapping.target_state} onChange={(event) => updateStateMapping(index, { target_state: event.target.value as ImportTemplateStateMapping['target_state'] })}><option value="check_in">دخول</option><option value="check_out">خروج</option></Select></Field>
                <Button variant="ghost" aria-label="حذف قيمة الحالة" onClick={() => removeStateMapping(index)} icon={<X className="w-3.5 h-3.5" />} />
              </div>
            ))}
            <Button variant="secondary" onClick={addStateMapping} icon={<Plus className="w-3 h-3" />}>إضافة قيمة حالة</Button>
          </div>
        </Card>
      </Modal>
    </Page>
  )
}
