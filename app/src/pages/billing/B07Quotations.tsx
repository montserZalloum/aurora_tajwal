import { useMemo, useState } from 'react'
import { BadgeCheck, FileSignature, Plus, Send, ShieldAlert } from 'lucide-react'
import {
  HOUR_CLASSES,
  HOUR_CLASS_LABEL_AR,
  QUOTATION_ACCEPT_ACTION_LABEL_AR,
  QUOTATION_ACCEPT_CONTRACT_ACTION_LABEL_AR,
  QUOTATION_LINE_KIND_LABEL_AR,
  QUOTATION_LINE_KINDS,
  QUOTATION_STATUS_LABEL_AR,
  QUOTATION_STATUSES,
  UOM_LABEL_AR,
  UOMS,
  type HourClass,
  type QuotationLineKind,
  type QuotationLineWrite,
  type QuotationRow,
  type QuotationStatus,
} from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import {
  useAcceptQuotation,
  useCreateQuotation,
  useQuotation,
  useQuotationAcceptPreview,
  useQuotations,
  useRejectQuotation,
  useSendQuotation,
  useSupersedeQuotation,
  useUpdateQuotation,
} from '../../api/quotations'
import { useAllCommercialContracts, useClients, type ClientRow } from '../../api/org'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { useJobTitle, useJobTitleGrades, useJobTitles } from '../../api/lookups'
import { usePersonFiles } from '../../api/identity'
import type { QuotationAcceptPreviewResponse, QuotationResponse } from '../../api/quotations'
import { currentPeriod } from '../../lib/business-date'
import { addDaysIso, dayAfter } from '../../lib/iso-date'
import { Badge } from '../../ui/Badge'
import { Callout, Card } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Button } from '../../ui/Button'
import { Num } from '../../ui/Num'
import { Page } from '../../ui/Page'
import { Pager } from '../../ui/Pager'
import { PersonPicker, type PersonRef } from '../../ui/PersonPicker'
import type { ScreenDef } from '../../nav/screens'

const LIST_LIMIT = 25
const EMPTY_CLIENTS: ClientRow[] = []
const EMPTY_QUOTATIONS: QuotationRow[] = []

type DraftLine = {
  localId: string
  mode: 'title_grade' | 'person'
  kind: QuotationLineKind
  billing_title_id: string
  grade_id: string
  person_id: string
  hour_class: HourClass | ''
  uom: (typeof UOMS)[number]
  unit_rate: string
  note: string
}

function emptyLine(mode: DraftLine['mode'], localId: string): DraftLine {
  return {
    localId,
    mode,
    kind: 'labor',
    billing_title_id: '',
    grade_id: '',
    person_id: '',
    hour_class: 'regular',
    uom: 'hour',
    unit_rate: '',
    note: '',
  }
}

function statusTone(status: QuotationStatus): 'slate' | 'blue' | 'emerald' | 'red' | 'amber' {
  if (status === 'sent') return 'blue'
  if (status === 'accepted') return 'emerald'
  if (status === 'rejected') return 'red'
  if (status === 'expired') return 'amber'
  return 'slate'
}

function toRequestLine(line: DraftLine): QuotationLineWrite {
  return {
    kind: line.kind,
    billing_title_id: line.mode === 'title_grade' ? line.billing_title_id || null : null,
    grade_id: line.mode === 'title_grade' ? line.grade_id || null : null,
    person_id: line.mode === 'person' ? line.person_id || null : null,
    hour_class: line.hour_class || null,
    uom: line.uom,
    unit_rate: line.unit_rate,
    note: line.note.trim() ? line.note : null,
  }
}

function PreviewPriceSubject({ row }: {
  row: QuotationAcceptPreviewResponse['price_list_rows_to_create'][number]
}) {
  const titleQuery = useJobTitle(row.billing_title_id ?? undefined)
  const gradesQuery = useJobTitleGrades(row.billing_title_id ?? undefined, { page: 1, limit: 500 })
  const personQueries = usePersonFiles(row.person_id ? [row.person_id] : [])
  const personName = personQueries[0]?.data?.name_ar
  const titleName = titleQuery.data?.name_ar
  const gradeName = gradesQuery.data?.rows.find((grade) => grade.id === row.grade_id)?.name_ar
  const subject = row.person_id
    ? `الشخص: ${personName ?? 'بند شخص'}`
    : `المسمى: ${titleName ?? (row.billing_title_id ? 'مسمى مهني' : 'سعر عام')} · الدرجة: ${gradeName ?? (row.grade_id ? 'درجة مرتبطة' : 'بدون درجة')}`

  return <>{subject}</>
}

type QuotationEditorProps = {
  quotationId?: string
  clients: ClientRow[]
  canManage: boolean
  onClose: () => void
  onSaved: () => void
}

function QuotationEditor(props: QuotationEditorProps) {
  const detailQuery = useQuotation(props.quotationId)
  if (props.quotationId === undefined) return <QuotationEditorForm {...props} />
  if (detailQuery.isPending) {
    return (
      <Modal open onClose={props.onClose} title="تفاصيل عرض السعر" icon={<FileSignature className="w-4 h-4" />}>
        <p className="text-xs text-slate-500">جارٍ تحميل العرض وبنوده…</p>
      </Modal>
    )
  }
  if (detailQuery.isError || !detailQuery.data) {
    return (
      <Modal open onClose={props.onClose} title="تفاصيل عرض السعر" icon={<FileSignature className="w-4 h-4" />}>
        <Callout tone="red" title="تعذّر تحميل العرض">
          {detailQuery.error?.messageAr || 'أعد المحاولة.'}
        </Callout>
      </Modal>
    )
  }
  return <QuotationEditorForm {...props} initial={detailQuery.data} key={props.quotationId} />
}

function QuotationEditorForm({ quotationId, clients, canManage, onClose, onSaved, initial }: QuotationEditorProps & {
  initial?: QuotationResponse
}) {
  const isNew = initial === undefined
  const initialQuotation = initial?.quotation
  const titlesQuery = useJobTitles({ page: 1, limit: 500, billingOnly: true })
  const [clientId, setClientId] = useState(initialQuotation?.client_id ?? clients[0]?.id ?? '')
  const [contractId, setContractId] = useState(initialQuotation?.commercial_contract_id ?? '')
  const [title, setTitle] = useState(initialQuotation?.title_ar ?? '')
  const [validFrom, setValidFrom] = useState(initialQuotation?.valid_from ?? `${currentPeriod()}-01`)
  const [validTo, setValidTo] = useState(
    initialQuotation?.valid_to ? addDaysIso(initialQuotation.valid_to, -1) : '',
  )
  const [currency, setCurrency] = useState(initialQuotation?.currency ?? 'JOD')
  const [taxRate, setTaxRate] = useState(initialQuotation?.tax_rate ?? '')
  const [notes, setNotes] = useState(initialQuotation?.notes ?? '')
  const [lines, setLines] = useState<DraftLine[]>(() => initial
    ? initial.lines.map((line) => ({
      localId: line.id,
      mode: line.person_id ? 'person' : 'title_grade',
      kind: line.kind,
      billing_title_id: line.billing_title_id ?? '',
      grade_id: line.grade_id ?? '',
      person_id: line.person_id ?? '',
      hour_class: line.hour_class ?? '',
      uom: line.uom as (typeof UOMS)[number],
      unit_rate: line.unit_rate,
      note: line.note ?? '',
    }))
    : [emptyLine('title_grade', 'line-1')])
  const [nextLine, setNextLine] = useState(initial ? initial.lines.length + 1 : 2)
  const createMutation = useCreateQuotation()
  const updateMutation = useUpdateQuotation()
  const selectedClientId = clientId || (isNew ? clients[0]?.id ?? '' : '')
  const contractQuery = useAllCommercialContracts({
    client: selectedClientId || undefined,
    as_of: validFrom || `${currentPeriod()}-01`,
    page: 1,
    limit: 200,
  })
  const personIds = useMemo(
    () => [...new Set(lines.flatMap((line) => (line.person_id ? [line.person_id] : [])))],
    [lines],
  )
  const personQueries = usePersonFiles(personIds)
  const personById = useMemo(
    () => new Map(personQueries.flatMap((query) => query.data ? [[query.data.id, query.data] as const] : [])),
    [personQueries],
  )
  const locked = !canManage || (!isNew && initialQuotation?.status !== 'draft')

  const contractRows = contractQuery.data?.rows ?? []
  const effectiveContractId = contractRows.some((contract) => contract.id === contractId) ? contractId : ''
  const pending = createMutation.isPending || updateMutation.isPending
  const mutationError = createMutation.error ?? updateMutation.error
  const canSave = canManage && !locked && !!selectedClientId && !!title.trim() && !!validFrom && lines.length > 0 &&
    !contractQuery.isPending && (!contractId || !!effectiveContractId) &&
    lines.every((line) => !!line.unit_rate.trim() && !!line.uom && (line.mode !== 'person' || !!line.person_id))

  function updateLine(index: number, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line, currentIndex) => currentIndex === index ? { ...line, ...patch } : line))
  }

  function addLine(mode: DraftLine['mode']) {
    const id = `line-${nextLine}`
    setNextLine((current) => current + 1)
    setLines((current) => [...current, emptyLine(mode, id)])
  }

  function save() {
    const body = {
      client_id: selectedClientId,
      commercial_contract_id: effectiveContractId || null,
      title_ar: title.trim(),
      valid_from: validFrom,
      valid_to: validTo ? dayAfter(validTo) : null,
      ...(currency.trim() ? { currency: currency.trim() } : {}),
      ...(taxRate.trim() ? { tax_rate: taxRate } : {}),
      notes: notes.trim() ? notes : null,
      lines: lines.map(toRequestLine),
    }
    if (isNew) {
      createMutation.mutate(body, { onSuccess: onSaved })
    } else if (quotationId) {
      updateMutation.mutate({ id: quotationId, body }, { onSuccess: onSaved })
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'عرض سعر جديد' : 'تفاصيل عرض السعر'}
      icon={<FileSignature className="w-4 h-4" />}
      width="max-w-6xl"
      footer={(
        <>
          <Button onClick={onClose}>إغلاق</Button>
          {canManage && !locked && <Button variant="primary" disabled={!canSave || pending} onClick={save}>{pending ? 'جارٍ الحفظ…' : 'حفظ المسوّدة'}</Button>}
        </>
      )}
    >
      {initial && initialQuotation?.status !== 'draft' && (
        <Callout tone="amber" title="العرض مقفل بعد إرساله">
          لا يمكن تعديل هذا العرض بعد إرساله. أنشئ عرضاً جديداً عند الحاجة إلى تغيير البنود.
        </Callout>
      )}
      {contractId && !contractQuery.isPending && !contractRows.some((contract) => contract.id === contractId) && (
        <Callout tone="amber" title="العقد غير سارٍ في تاريخ بداية العرض">
          لا يمكن حفظ المسوّدة لأن العقد المرتبط غير ساري في {validFrom || 'تاريخ البداية'}. اختر عقداً سارياً في هذا التاريخ أو أزل الارتباط.
        </Callout>
      )}
      {mutationError && <Callout tone="red" title="تعذّر حفظ العرض">{mutationError.messageAr || mutationError.messageEn}</Callout>}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="العميل" required>
          <Select value={selectedClientId} disabled={locked} onChange={(event) => { setClientId(event.target.value); setContractId('') }}>
            <option value="">اختر العميل</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="العقد التجاري">
          <Select value={effectiveContractId} disabled={locked || !selectedClientId} onChange={(event) => setContractId(event.target.value)}>
            <option value="">بدون عقد مرتبط</option>
            {contractRows.map((contract) => <option key={contract.id} value={contract.id}>{commercialContractLabel(contract, clients.find((client) => client.id === contract.client_id)?.name_ar ?? 'عقد تجاري', contractRows)}</option>)}
          </Select>
        </Field>
        <Field label="عنوان العرض" required>
          <Input value={title} disabled={locked} onChange={(event) => setTitle(event.target.value)} />
        </Field>
        <Field label="صالح من" required>
          <Input type="date" value={validFrom} disabled={locked} onChange={(event) => setValidFrom(event.target.value)} />
        </Field>
        <Field label="صالح حتى" hint="يشمل هذا اليوم">
          <Input type="date" value={validTo} disabled={locked} onChange={(event) => setValidTo(event.target.value)} />
        </Field>
        <Field label="العملة">
          <Input value={currency} disabled={locked} onChange={(event) => setCurrency(event.target.value)} />
        </Field>
        <Field label="نسبة الضريبة" hint="قيمة عشرية كما وردت في طلب الحفظ">
          <Input inputMode="decimal" value={taxRate} disabled={locked} onChange={(event) => setTaxRate(event.target.value)} />
        </Field>
        <Field label="ملاحظات" className="md:col-span-2">
          <Textarea value={notes} disabled={locked} onChange={(event) => setNotes(event.target.value)} />
        </Field>
      </div>
      {contractQuery.isError && <p className="text-[10px] text-red-700">تعذّر تحميل عقود العميل.</p>}
      <Card
        title="بنود العرض"
        actions={!locked && (
          <>
            <Button icon={<Plus className="w-3 h-3" />} onClick={() => addLine('title_grade')}>إضافة بند مسمى ودرجة</Button>
            <Button icon={<Plus className="w-3 h-3" />} onClick={() => addLine('person')}>إضافة بند شخص</Button>
          </>
        )}
      >
        {lines.length === 0 && <p className="text-xs text-slate-500">أضف بنداً واحداً على الأقل.</p>}
        <div className="space-y-3">
          {lines.map((line, index) => (
            <QuotationLineEditor
              key={line.localId}
              line={line}
              index={index}
              titles={titlesQuery.data?.rows ?? []}
              person={personById.get(line.person_id)}
              locked={locked}
              onChange={(patch) => updateLine(index, patch)}
              onRemove={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
            />
          ))}
        </div>
      </Card>
    </Modal>
  )
}

function QuotationLineEditor({ line, index, titles, person, locked, onChange, onRemove }: {
  line: DraftLine
  index: number
  titles: NonNullable<ReturnType<typeof useJobTitles>['data']>['rows']
  person?: PersonRef
  locked: boolean
  onChange: (patch: Partial<DraftLine>) => void
  onRemove: () => void
}) {
  const gradesQuery = useJobTitleGrades(line.billing_title_id || undefined, { page: 1, limit: 500 })
  const gradeRows = gradesQuery.data?.rows ?? []
  const titleRows = titles.map((title) => ({ id: title.id, name_ar: title.name_ar }))

  return (
    <div className="border border-slate-200 rounded p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Badge tone="slate">{line.mode === 'person' ? 'بند شخص' : 'بند مسمى ودرجة'} · {index + 1}</Badge>
        {!locked && <Button variant="ghost" onClick={onRemove}>حذف البند</Button>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <Field label="نوع البند" required>
          <Select value={line.kind} disabled={locked} onChange={(event) => onChange({ kind: event.target.value as QuotationLineKind })}>
            {QUOTATION_LINE_KINDS.map((kind) => <option key={kind} value={kind}>{QUOTATION_LINE_KIND_LABEL_AR[kind]}</option>)}
          </Select>
        </Field>
        {line.mode === 'title_grade' ? (
          <>
            <Field label="المسمى المهني">
              <Select value={line.billing_title_id} disabled={locked} onChange={(event) => onChange({ billing_title_id: event.target.value, grade_id: '' })}>
                <option value="">اختر المسمى</option>
                {line.billing_title_id && !titleRows.some((title) => title.id === line.billing_title_id) && <option value={line.billing_title_id}>مسمى مرتبط بهذا العرض</option>}
                {titleRows.map((title) => <option key={title.id} value={title.id}>{title.name_ar}</option>)}
              </Select>
            </Field>
            <Field label="الدرجة">
              <Select value={line.grade_id} disabled={locked || !line.billing_title_id} onChange={(event) => onChange({ grade_id: event.target.value })}>
                <option value="">بدون درجة</option>
                {line.grade_id && !gradeRows.some((grade) => grade.id === line.grade_id) && <option value={line.grade_id}>درجة مرتبطة بهذا العرض</option>}
                {gradeRows.map((grade) => <option key={grade.id} value={grade.id}>{grade.name_ar}</option>)}
              </Select>
            </Field>
          </>
        ) : (
          <Field label="الشخص" className="md:col-span-2">
            {locked ? (
              <span className="text-xs text-slate-700">
                {person?.name_ar ?? (line.person_id ? 'الشخص المرتبط بهذا العرض' : 'لم يُحدّد شخص')}
              </span>
            ) : (
              <PersonPicker
                value={line.person_id || null}
                selected={person ?? (line.person_id ? { id: line.person_id, name_ar: 'الشخص المرتبط بهذا العرض', master_job_number: null } : null)}
                onChange={(value) => onChange({ person_id: value?.id ?? '' })}
              />
            )}
          </Field>
        )}
        <Field label="فئة الساعات">
          <Select value={line.hour_class} disabled={locked} onChange={(event) => onChange({ hour_class: event.target.value as HourClass | '' })}>
            <option value="">غير محددة</option>
            {HOUR_CLASSES.map((hourClass) => <option key={hourClass} value={hourClass}>{HOUR_CLASS_LABEL_AR[hourClass]}</option>)}
          </Select>
        </Field>
        <Field label="وحدة القياس" required>
          <Select value={line.uom} disabled={locked} onChange={(event) => onChange({ uom: event.target.value as DraftLine['uom'] })}>
            {UOMS.map((uom) => <option key={uom} value={uom}>{UOM_LABEL_AR[uom]}</option>)}
          </Select>
        </Field>
        <Field label="سعر الوحدة" required>
          <Input inputMode="decimal" value={line.unit_rate} disabled={locked} onChange={(event) => onChange({ unit_rate: event.target.value })} />
        </Field>
        <Field label="ملاحظة" className="md:col-span-2">
          <Input value={line.note} disabled={locked} onChange={(event) => onChange({ note: event.target.value })} />
        </Field>
      </div>
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const meQuery = useMe()
  const permissions = meQuery.data?.permissions ?? []
  const canManage = permissions.includes('billing.quotation.manage')
  const canAccept = permissions.includes('billing.quotation.accept')
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<QuotationStatus | ''>('')
  const [editorId, setEditorId] = useState<string>()
  const [editorOpen, setEditorOpen] = useState(false)
  const [previewId, setPreviewId] = useState<string>()
  const [evidenceKey, setEvidenceKey] = useState('')
  const [acceptedContact, setAcceptedContact] = useState('')
  const [supersedeId, setSupersedeId] = useState<string>()
  const [replacementId, setReplacementId] = useState('')
  const [replacementPage, setReplacementPage] = useState(1)
  const listQuery = useQuotations({ page, limit: LIST_LIMIT, status: status || undefined })
  const clientsQuery = useClients({ page: 1, limit: 500 })
  const rows = listQuery.data?.rows ?? EMPTY_QUOTATIONS
  const clients = clientsQuery.data?.rows ?? EMPTY_CLIENTS
  const supersedeTarget = rows.find((row) => row.id === supersedeId)
  const replacementQuery = useQuotations({
    client: supersedeTarget?.client_id,
    page: replacementPage,
    limit: LIST_LIMIT,
    enabled: supersedeTarget !== undefined,
  })
  const replacementRows = (replacementQuery.data?.rows ?? []).filter((row) =>
    row.id !== supersedeId && (row.status === 'draft' || row.status === 'sent'),
  )
  const clientNameById = useMemo(() => new Map(clients.map((client) => [client.id, client.name_ar] as const)), [clients])
  const sendMutation = useSendQuotation()
  const rejectMutation = useRejectQuotation()
  const supersedeMutation = useSupersedeQuotation()
  const previewMutation = useQuotationAcceptPreview()
  const acceptMutation = useAcceptQuotation()
  const totalRowCount = listQuery.data?.total_row_count ?? 0
  const preview = previewMutation.data
  const mutationError = sendMutation.error ?? rejectMutation.error ?? supersedeMutation.error ?? previewMutation.error ?? acceptMutation.error

  function clearActionErrors() {
    sendMutation.reset()
    rejectMutation.reset()
    supersedeMutation.reset()
    previewMutation.reset()
    acceptMutation.reset()
  }

  function closePreview() {
    setPreviewId(undefined)
    clearActionErrors()
  }

  function closeSupersede() {
    setSupersedeId(undefined)
    clearActionErrors()
  }

  function closeEditor() {
    setEditorOpen(false)
    clearActionErrors()
  }

  function startNew() {
    if (!canManage) return
    setEditorId(undefined)
    setEditorOpen(true)
  }

  function openQuotation(id: string) {
    setEditorId(id)
    setEditorOpen(true)
  }

  function openPreview(row: QuotationRow) {
    if (!canAccept || row.status !== 'sent') return
    acceptMutation.reset()
    previewMutation.reset()
    setEvidenceKey('')
    setAcceptedContact('')
    setPreviewId(row.id)
    previewMutation.mutate(row.id)
  }

  function openSupersede(row: QuotationRow) {
    if (!canManage) return
    clearActionErrors()
    setReplacementId('')
    setReplacementPage(1)
    setSupersedeId(row.id)
  }

  function confirmSupersede() {
    if (!canManage || !supersedeId || !replacementId) return
    supersedeMutation.mutate(
      { id: supersedeId, body: { replacement_quotation_id: replacementId } },
      { onSuccess: closeSupersede },
    )
  }

  function confirmAccept() {
    if (!canAccept || !previewId || !evidenceKey.trim() || !acceptedContact.trim()) return
    acceptMutation.mutate(
      { id: previewId, body: { accepted_evidence_key: evidenceKey.trim(), accepted_by_contact: acceptedContact.trim() } },
      { onSuccess: closePreview },
    )
  }

  const columns = [
    { key: 'number', header: 'رقم العرض', render: (row: QuotationRow) => row.number ?? '—' },
    { key: 'title', header: 'عنوان العرض', render: (row: QuotationRow) => <span className="font-semibold">{row.title_ar}</span> },
    { key: 'client', header: 'العميل', render: (row: QuotationRow) => clientNameById.get(row.client_id) ?? '—' },
    { key: 'valid', header: 'الصلاحية', render: (row: QuotationRow) => <span className="num">{row.valid_from}{row.valid_to ? ` — ${addDaysIso(row.valid_to, -1)}` : ''}</span> },
    {
      key: 'status',
      header: 'الحالة',
      render: (row: QuotationRow) => <Badge tone={statusTone(row.status)}>{QUOTATION_STATUS_LABEL_AR[row.status]}</Badge>,
    },
    {
      key: 'actions',
      header: 'الإجراءات',
      render: (row: QuotationRow) => (
        <div className="flex items-center gap-1 flex-wrap">
          <Button onClick={() => openQuotation(row.id)}>{row.status === 'draft' && canManage ? 'تحرير' : 'التفاصيل'}</Button>
          {row.status === 'draft' && canManage && (
            <Button
              icon={<Send className="w-3 h-3" />}
              disabled={sendMutation.isPending}
              onClick={() => { sendMutation.reset(); sendMutation.mutate({ id: row.id, body: {} }) }}
            >
              {sendMutation.isPending ? 'جارٍ الإرسال…' : 'إرسال'}
            </Button>
          )}
          {row.status === 'sent' && (
            <>
              {canAccept && <Button variant="primary" icon={<BadgeCheck className="w-3 h-3" />} onClick={() => openPreview(row)}>قبول</Button>}
              {canManage && (
                <Button
                  variant="danger"
                  disabled={rejectMutation.isPending}
                  onClick={() => { rejectMutation.reset(); rejectMutation.mutate({ id: row.id, body: {} }) }}
                >
                  {rejectMutation.isPending ? 'جارٍ الرفض…' : 'رفض'}
                </Button>
              )}
            </>
          )}
          {canManage && (row.status === 'sent' || row.status === 'accepted') && (
            <Button onClick={() => openSupersede(row)}>استبدال</Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      title="عروض الأسعار"
      subtitle="إعداد المسوّدات وإرسالها ومراجعة القبول قبل تحديث قائمة الأسعار"
      icon={<FileSignature className="w-4 h-4" />}
      actions={canManage && <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={startNew}>عرض سعر جديد</Button>}
      toolbar={(
        <Field label="الحالة">
          <Select value={status} onChange={(event) => { setStatus(event.target.value as QuotationStatus | ''); setPage(1) }}>
            <option value="">كل الحالات</option>
            {QUOTATION_STATUSES.map((value) => <option key={value} value={value}>{QUOTATION_STATUS_LABEL_AR[value]}</option>)}
          </Select>
        </Field>
      )}
    >
      {mutationError && <Callout tone="red" title="تعذّر تنفيذ الإجراء">{mutationError.messageAr || mutationError.messageEn}</Callout>}
      {listQuery.isError && <Callout tone="red" title="تعذّر تحميل العروض">{listQuery.error.messageAr || 'أعد المحاولة.'}</Callout>}
      <Card
        title="قائمة العروض"
        footer={<div className="flex items-center justify-between gap-3"><span className="text-[10px] text-slate-500">الإجمالي عن <Num value={totalRowCount} kind="int" /> عرض سعر</span><Pager page={page} limit={LIST_LIMIT} totalRowCount={totalRowCount} onPage={setPage} /></div>}
      >
        <DataTable
          rows={rows}
          cols={columns}
          rowKey={(row) => row.id}
          footer
          totalRowCount={totalRowCount}
          countLabel="عرض سعر"
          empty={listQuery.isPending ? 'جارٍ تحميل العروض…' : 'لا توجد عروض بهذه الحالة'}
        />
      </Card>

      {editorOpen && (
        <QuotationEditor
          key={editorId ?? 'new'}
          quotationId={editorId}
          clients={clients}
          canManage={canManage}
          onClose={closeEditor}
          onSaved={closeEditor}
        />
      )}

      <Modal
        open={previewId !== undefined && canAccept}
        onClose={closePreview}
        title="معاينة قبول العرض"
        icon={<BadgeCheck className="w-4 h-4" />}
        width="max-w-4xl"
        footer={(
          <>
            <Button onClick={closePreview}>إغلاق</Button>
            <Button variant="primary" disabled={!preview || !evidenceKey.trim() || !acceptedContact.trim() || acceptMutation.isPending} onClick={confirmAccept}>
              {acceptMutation.isPending ? 'جارٍ تأكيد القبول…' : 'تأكيد القبول'}
            </Button>
          </>
        )}
      >
        {previewMutation.isPending && <p className="text-xs text-slate-500">جارٍ إعداد المعاينة…</p>}
        {previewMutation.isError && <Callout tone="red" title="تعذّر إعداد المعاينة">{previewMutation.error.messageAr || 'أعد المحاولة.'}</Callout>}
        {preview && (
          <>
            <Callout tone="blue" title="إجراء العقد">{QUOTATION_ACCEPT_CONTRACT_ACTION_LABEL_AR[preview.contract_action]}</Callout>
            <DataTable
              rows={preview.price_list_rows_to_create}
              rowKey={(row, index) => `${row.price_list_id}:${index}`}
              dense
              cols={[
                { key: 'subject', header: 'المسمى أو الشخص', render: (row) => <PreviewPriceSubject row={row} /> },
                { key: 'hour_class', header: 'فئة الساعات', render: (row) => row.hour_class ? HOUR_CLASS_LABEL_AR[row.hour_class] : '—' },
                { key: 'rate', header: 'السعر', numeric: true, render: (row) => <Num value={row.unit_rate} kind="money" /> },
                { key: 'action', header: 'الإجراء', render: (row) => QUOTATION_ACCEPT_ACTION_LABEL_AR[row.action] },
              ]}
              empty="لا توجد صفوف أسعار جديدة"
            />
            <p className="text-[10px] text-slate-500">تتضمن المعاينة جميع صفوف قائمة الأسعار التي سيضيفها القبول.</p>
          </>
        )}
        {acceptMutation.error && <Callout tone="red" title="تعذّر قبول العرض">{acceptMutation.error.messageAr || acceptMutation.error.messageEn}</Callout>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="دليل التوقيع" required hint="رابط أو معرّف وثيقة التوقيع">
            <Input value={evidenceKey} onChange={(event) => setEvidenceKey(event.target.value)} />
          </Field>
          <Field label="اسم ممثل العميل" required>
            <Input value={acceptedContact} onChange={(event) => setAcceptedContact(event.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={supersedeId !== undefined && canManage}
        onClose={closeSupersede}
        title="استبدال العرض"
        icon={<ShieldAlert className="w-4 h-4" />}
        footer={(
          <>
            <Button onClick={closeSupersede}>إلغاء</Button>
            <Button variant="primary" disabled={!replacementId || supersedeMutation.isPending} onClick={confirmSupersede}>
              {supersedeMutation.isPending ? 'جارٍ الاستبدال…' : 'تأكيد الاستبدال'}
            </Button>
          </>
        )}
      >
        <Field label="العرض البديل" required>
          <Select value={replacementId} disabled={replacementQuery.isPending} onChange={(event) => setReplacementId(event.target.value)}>
            <option value="">اختر مسوّدة أو عرضاً مرسلاً للعميل نفسه</option>
            {replacementRows.map((row) => <option key={row.id} value={row.id}>{row.number ?? row.title_ar}</option>)}
          </Select>
        </Field>
        {replacementQuery.isError && <Callout tone="red" title="تعذّر تحميل العروض البديلة">{replacementQuery.error.messageAr || 'أعد المحاولة.'}</Callout>}
        {replacementQuery.isPending && <p className="text-[10px] text-slate-500">جارٍ تحميل عروض العميل…</p>}
        {!replacementQuery.isPending && replacementRows.length === 0 && <p className="text-[10px] text-amber-800">لا يوجد عرض بديل صالح لهذا العميل.</p>}
        {replacementQuery.data && (
          <div className="flex items-center justify-between gap-3 mt-2">
            <span className="text-[10px] text-slate-500">الإجمالي عن <Num value={replacementQuery.data.total_row_count} kind="int" /> عرض</span>
            <Pager
              page={replacementPage}
              limit={LIST_LIMIT}
              totalRowCount={replacementQuery.data.total_row_count}
              onPage={setReplacementPage}
            />
          </div>
        )}
        {supersedeMutation.error && <Callout tone="red" title="تعذّر استبدال العرض">{supersedeMutation.error.messageAr || supersedeMutation.error.messageEn}</Callout>}
      </Modal>
    </Page>
  )
}
