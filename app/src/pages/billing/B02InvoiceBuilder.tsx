import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calculator, FileText, Lock, ReceiptText, Send, ShieldAlert, X } from 'lucide-react'
import {
  CREDIT_NOTE_PURPOSE_LABEL_AR,
  CREDIT_NOTE_STATUS_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
  INVOICE_STATUS_LABEL_AR,
} from '@tajwal/contracts'
import type { InvoicePreviewLine, InvoicePreviewRequest, InvoiceRow, InvoiceTemplateRow } from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import { useCreditNotes } from '../../api/billing-corrections'
import { ApiError } from '../../api/client'
import {
  useCancelInvoice,
  useCreateInvoice,
  useDecideInvoiceSupersede,
  useInvoicePreview,
  useInvoiceTemplates,
  useInvoices,
  useIssueInvoice,
  useRegenerateInvoice,
  useRequestInvoiceSupersede,
} from '../../api/invoices'
import { useReasonCodes } from '../../api/identity'
import { useAllCommercialContracts, useClients, useWorkPackages } from '../../api/org'
import { commercialContractLabel } from '../../lib/commercial-contract-label'
import { currentPeriod } from '../../lib/business-date'
import { TESTIDS } from '../../testids'
import { Badge, RefTag } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout, Card } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Field, Select, Textarea } from '../../ui/Field'
import { Page, EmptyState } from '../../ui/Page'
import { Modal } from '../../ui/Modal'
import { MonthPicker } from '../../ui/MonthPicker'
import { Code, Num } from '../../ui/Num'
import type { ScreenDef } from '../../nav/screens'

function arabicError(error: unknown): string {
  if (error instanceof ApiError && error.messageAr) return error.messageAr
  return 'تعذّر إتمام الطلب. حاول مرة أخرى.'
}

const TEMPLATE_COLUMN_LABELS: Record<string, string> = {
  description_ar: 'الوصف',
  quantity: 'الكمية',
  uom: 'الوحدة',
  unit_rate: 'سعر الوحدة',
  amount: 'المبلغ',
  period_of_work: 'فترة العمل',
  hour_class: 'صنف الساعة',
}

function PreviewLines({ lines, totalRowCount }: { lines: InvoicePreviewLine[]; totalRowCount: number }) {
  const cols: Col<InvoicePreviewLine>[] = [
    { key: 'description', header: 'البند', render: (line) => <span>{line.description_ar}</span> },
    {
      key: 'hour_class',
      header: 'صنف الساعة',
      render: (line) => line.hour_class ? HOUR_CLASS_LABEL_AR[line.hour_class] : '—',
    },
    {
      key: 'quantity',
      header: 'الكمية',
      numeric: true,
      render: (line) => line.quantity === null ? '—' : <Num value={line.quantity} kind="num" />,
    },
    { key: 'unit_rate', header: 'سعر الوحدة', numeric: true, render: (line) => <Num value={line.unit_rate} kind="money" /> },
    { key: 'amount', header: 'المبلغ', numeric: true, render: (line) => <Num value={line.amount} kind="money" bold /> },
    { key: 'source_count', header: 'بنود المصدر', numeric: true, render: (line) => <Num value={line.source_line_count} kind="int" /> },
  ]
  return <DataTable cols={cols} rows={lines} rowKey={(line, index) => `${line.description_ar}-${index}`} footer totalRowCount={totalRowCount} countLabel="بند مصدر" dense />
}

function TemplatePreview({
  template,
  contractCode,
}: {
  template: InvoiceTemplateRow | undefined
  contractCode: string | undefined
}) {
  const columnLabels = template?.layout.columns
    .map((column) => TEMPLATE_COLUMN_LABELS[column])
    .filter((label): label is string => label !== undefined)
  return (
    <Card title="معاينة القالب" icon={<FileText className="w-3.5 h-3.5" />} refId="FR-BIL-1" dense>
      {template ? (
        <div className="p-3 space-y-2 text-xs">
          <div className="font-bold text-slate-800">{template.name_ar}</div>
          {template.layout.sections.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="أقسام القالب">
              {template.layout.sections.map((section) => <Badge key={section.key} tone="slate">{section.title_ar}</Badge>)}
            </div>
          )}
          {columnLabels && columnLabels.length > 0 && (
            <div className="flex flex-wrap gap-1.5"><span className="text-slate-500">الأعمدة:</span>{columnLabels.map((label, index) => <Badge key={`${label}-${index}`} tone="blue">{label}</Badge>)}</div>
          )}
          {template.layout.footer_text && <p className="border-t border-slate-200 pt-2 text-slate-600">{template.layout.footer_text}</p>}
        </div>
      ) : (
        <p className="p-3 text-xs text-slate-500">
          {contractCode ? <>يُستخدم القالب المرتبط بالعقد <Code>{contractCode}</Code>.</> : 'اختر عقداً لعرض قالب الفاتورة.'}
        </p>
      )}
    </Card>
  )
}

export default function B02InvoiceBuilder({ screen }: { screen: ScreenDef }) {
  const [period, setPeriod] = useState(currentPeriod())
  const [contractId, setContractId] = useState('')
  const [workPackageId, setWorkPackageId] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [issueOpen, setIssueOpen] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<InvoiceRow | null>(null)
  const [cancelReasonId, setCancelReasonId] = useState('')
  const [supersedeOpen, setSupersedeOpen] = useState(false)
  const [supersedeReasonId, setSupersedeReasonId] = useState('')
  const [supersedeNote, setSupersedeNote] = useState('')
  const [draftForIssueId, setDraftForIssueId] = useState('')
  const [draftForIssueTemplateId, setDraftForIssueTemplateId] = useState<string | null>(null)
  const [previewedRequestKey, setPreviewedRequestKey] = useState('')
  const [issuedNumber, setIssuedNumber] = useState('')
  const [actionError, setActionError] = useState('')

  const contracts = useAllCommercialContracts({ page: 1, limit: 500, as_of: `${period}-01` })
  const clients = useClients({ page: 1, limit: 500 })
  const clientNames = new Map((clients.data?.rows ?? []).map((row) => [row.id, row.name_ar]))
  const selectedContract = contracts.data?.rows.find((contract) => contract.id === contractId)
  const packages = useWorkPackages({ contract: contractId || undefined, page: 1, limit: 500 })
  const templates = useInvoiceTemplates(contractId || undefined)
  const invoices = useInvoices(
    {
      contract: contractId || undefined,
      package: workPackageId || undefined,
      period,
      page: 1,
      limit: 500,
    },
    { enabled: !!contractId },
  )
  const reasonCodes = useReasonCodes('billing')
  const me = useMe()
  const preview = useInvoicePreview()
  const createInvoice = useCreateInvoice()
  const regenerateInvoice = useRegenerateInvoice()
  const issueInvoice = useIssueInvoice()
  const cancelInvoice = useCancelInvoice()
  const requestSupersede = useRequestInvoiceSupersede()
  const decideSupersede = useDecideInvoiceSupersede()
  const templateReadState = templates.error ? 'unreadable' : templates.data ? 'readable' : 'loading'

  useEffect(() => {
    const rows = contracts.data?.rows
    if (!rows || rows.length === 0) return
    if (!contractId || !rows.some((contract) => contract.id === contractId)) setContractId(rows[0].id)
  }, [contracts.data, contractId])

  useEffect(() => {
    setWorkPackageId('')
    setTemplateId('')
  }, [contractId])

  useEffect(() => {
    setDraftForIssueId('')
    setDraftForIssueTemplateId(null)
    setPreviewedRequestKey('')
    setIssuedNumber('')
    setIssueOpen(false)
    setActionError('')
    preview.reset()
  // A changed preview input drops the preview and draft bound to the prior scope.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractId, workPackageId, period, templateId, selectedContract?.invoice_template_id, templateReadState])

  const templateChoices = useMemo(() => {
    const periodStart = `${period}-01`
    const groups = new Map<string, InvoiceTemplateRow[]>()
    for (const template of templates.data?.rows ?? []) {
      if (template.valid_from.slice(0, 7) > period || (template.valid_to !== null && template.valid_to <= periodStart)) continue
      const versions = groups.get(template.series_id) ?? []
      versions.push(template)
      groups.set(template.series_id, versions)
    }
    return [...groups.values()].flatMap((unsortedVersions) => {
      const versions = unsortedVersions.toSorted((left, right) =>
        left.valid_from.localeCompare(right.valid_from) || left.id.localeCompare(right.id))
      const coveringPeriodStart = versions.find((template) =>
        template.valid_from <= periodStart && (template.valid_to === null || periodStart < template.valid_to))
      const chosen = coveringPeriodStart ?? versions[0]
      return chosen ? [chosen] : []
    })
  }, [period, templates.data?.rows])

  const selectedTemplateId = templateChoices.some((template) => template.id === templateId) ? templateId : ''

  const scopedInvoices = invoices.data?.rows ?? []
  const issuedInvoice = scopedInvoices.find((invoice) => invoice.status === 'issued')
  const draftInvoice = scopedInvoices.find((invoice) => invoice.status === 'draft')
  const creditNotes = useCreditNotes({ invoice: issuedInvoice?.id }, { enabled: !!issuedInvoice })
  const creditNotesReadable = creditNotes.isSuccess && !creditNotes.isError
  const pendingSupersede = creditNotesReadable
    ? creditNotes.data.rows.find((note) => note.purpose === 'supersede' && note.status === 'pending_second_approval')
    : undefined
  const canSupersede = me.data?.permissions.includes('billing.invoice.supersede') ?? false
  const canIssue = me.data?.permissions.includes('billing.invoice.issue') ?? false
  const canManageInvoice = me.data?.permissions.includes('billing.invoice.manage') ?? false
  const ownSupersedeRequest = !!pendingSupersede && pendingSupersede.prepared_by === me.data?.user.id
  const linkedTemplate = templates.data?.rows.find((template) => template.id === selectedContract?.invoice_template_id)
  const linkedTemplateForPeriod = templateChoices.find((template) => template.series_id === linkedTemplate?.series_id)
  const selectedTemplate = selectedTemplateId
    ? templateChoices.find((template) => template.id === selectedTemplateId)
    : linkedTemplateForPeriod
  const reasonRows = reasonCodes.data?.rows ?? []
  const currentBody = requestBody()
  const currentRequestKey = currentBody ? JSON.stringify(currentBody) : ''
  const previewForCurrentScope = !!preview.data && !!currentRequestKey && previewedRequestKey === currentRequestKey
  const blockers = previewForCurrentScope ? preview.data?.blockers ?? [] : []
  const expectedTemplateId = currentBody?.template_id ?? linkedTemplateForPeriod?.id ?? null
  const reusableDraft = draftForIssueId
    ? { id: draftForIssueId, template_id: draftForIssueTemplateId }
    : draftInvoice ?? null
  const draftTemplateMismatch = !!reusableDraft && reusableDraft.template_id !== expectedTemplateId
  const busy = createInvoice.isPending || regenerateInvoice.isPending || issueInvoice.isPending

  function requestBody(): InvoicePreviewRequest | null {
    if (!contractId) return null
    return {
      commercial_contract_id: contractId,
      period,
      ...(workPackageId ? { work_package_id: workPackageId } : {}),
      ...(templates.data && !templates.error && selectedTemplateId ? { template_id: selectedTemplateId } : {}),
    }
  }

  const runPreview = () => {
    const body = requestBody()
    if (!body || issuedInvoice) return
    setActionError('')
    setDraftForIssueId('')
    setDraftForIssueTemplateId(null)
    setIssuedNumber('')
    setPreviewedRequestKey('')
    preview.reset()
    const requestKey = JSON.stringify(body)
    preview.mutate(body, { onSuccess: () => setPreviewedRequestKey(requestKey) })
  }

  const confirmIssue = async () => {
    const body = requestBody()
    const requestKey = body ? JSON.stringify(body) : ''
    if (!canIssue || !body || !preview.data || previewedRequestKey !== requestKey || blockers.length > 0 || issuedInvoice || draftTemplateMismatch) return
    setActionError('')
    try {
      let invoiceId = ''
      if (reusableDraft) {
        invoiceId = reusableDraft.id
        const regenerated = await regenerateInvoice.mutateAsync(invoiceId)
        setDraftForIssueTemplateId(regenerated.invoice.template_id)
        if (regenerated.invoice.template_id !== expectedTemplateId) {
          setActionError('قالب المسوّدة لا يطابق القالب الذي عاينته. اختر القالب نفسه وأعد المعاينة، أو ألغِ المسوّدة.')
          return
        }
      } else {
        const draft = await createInvoice.mutateAsync(body)
        invoiceId = draft.invoice.id
        setDraftForIssueId(invoiceId)
        setDraftForIssueTemplateId(draft.invoice.template_id)
        if (draft.invoice.template_id !== expectedTemplateId) {
          setActionError('قالب المسوّدة لا يطابق القالب الذي عاينته. ألغِ المسوّدة قبل المتابعة.')
          return
        }
      }
      const issued = await issueInvoice.mutateAsync({ id: invoiceId, body: {} })
      setIssuedNumber(issued.invoice.number ?? '')
      setDraftForIssueId('')
      setIssueOpen(false)
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const submitCancel = async () => {
    if (!canManageInvoice || !cancelTarget || !cancelReasonId) return
    setActionError('')
    try {
      await cancelInvoice.mutateAsync({ id: cancelTarget.id, body: { reason_code_id: cancelReasonId } })
      setCancelTarget(null)
      setCancelReasonId('')
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const submitSupersedeRequest = async () => {
    if (!canSupersede || !issuedInvoice || !supersedeReasonId) return
    setActionError('')
    try {
      await requestSupersede.mutateAsync({
        id: issuedInvoice.id,
        body: { reason_code_id: supersedeReasonId, note: supersedeNote.trim() || null },
      })
      setSupersedeOpen(false)
      setSupersedeNote('')
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const decideSupersedeRequest = async (decision: 'approve' | 'reject') => {
    if (!canSupersede || !issuedInvoice) return
    setActionError('')
    try {
      await decideSupersede.mutateAsync({ id: issuedInvoice.id, decision, body: {} })
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  return (
    <Page screen={screen} icon={<FileText className="w-4 h-4" />}>
      <Card title="إعداد الفاتورة" icon={<Calculator className="w-3.5 h-3.5" />} refId="FR-BIL-9" dense>
        <div className="p-3 grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <Field label="العقد" required>
            <Select data-testid="b2-contract" value={contractId} onChange={(event) => setContractId(event.target.value)} disabled={contracts.isPending}>
              <option value="">اختر عقداً</option>
              {(contracts.data?.rows ?? []).map((contract) => <option key={contract.id} value={contract.id}>{commercialContractLabel(contract, clientNames.get(contract.client_id) ?? 'عقد تجاري', contracts.data?.rows ?? [])}</option>)}
            </Select>
          </Field>
          <Field label="حزمة العمل">
            <Select value={workPackageId} onChange={(event) => setWorkPackageId(event.target.value)} disabled={!contractId || packages.isPending}>
              <option value="">كل الحزم</option>
              {(packages.data?.rows ?? []).map((workPackage) => <option key={workPackage.id} value={workPackage.id}>{workPackage.name}</option>)}
            </Select>
          </Field>
          <Field label="الفترة" required>
            <MonthPicker data-testid="b2-period" value={period} onChange={(nextPeriod) => { setPeriod(nextPeriod); setTemplateId('') }} />
          </Field>
          {templates.data && !templates.error && templates.data.rows.length > 0 && (
            <Field label="قالب الفاتورة">
              <Select data-testid={TESTIDS.b2.template} value={selectedTemplateId} onChange={(event) => setTemplateId(event.target.value)}>
                <option value="">القالب المرتبط بالعقد</option>
                {templateChoices.map((template) => <option key={template.series_id} value={template.id}>{template.name_ar} · {template.valid_from}</option>)}
              </Select>
            </Field>
          )}
        </div>
      </Card>

      {contracts.isError && <Callout tone="red" title="تعذّر تحميل العقود">{arabicError(contracts.error)}</Callout>}
      {templates.error && templates.error.status !== 403 && <Callout tone="amber" title="تعذّر تحميل القوالب">{arabicError(templates.error)}</Callout>}
      {actionError && <Callout tone="red" title="تعذّر تنفيذ الإجراء">{actionError}</Callout>}
      {preview.error && <Callout tone="red" title="تعذّرت معاينة الفاتورة">{arabicError(preview.error)}</Callout>}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)] gap-3">
        <div className="space-y-3 min-w-0">
          <Card
            data-testid={previewForCurrentScope && preview.data ? 'b2-preview-result' : undefined}
            title="بنود الفاتورة المجمّعة"
            icon={<ReceiptText className="w-3.5 h-3.5" />}
            refId="FR-BIL-1"
            dense
            actions={(
              <div className="flex items-center gap-1.5">
                <Button data-testid="b2-preview" variant="primary" icon={<Calculator className="w-3.5 h-3.5" />} onClick={runPreview} disabled={!contractId || packages.isPending || templates.isLoading || preview.isPending || !!issuedInvoice}>
                  {preview.isPending ? 'جارٍ الاحتساب…' : 'احتساب'}
                </Button>
                <Button data-testid="b2-issue" variant="success" icon={<Send className="w-3.5 h-3.5" />} onClick={() => setIssueOpen(true)} disabled={!canIssue || !previewForCurrentScope || !!issuedInvoice || busy || draftTemplateMismatch}>
                  إصدار الفاتورة
                </Button>
              </div>
            )}
            footer={previewForCurrentScope && preview.data ? <RowCount n={preview.data.line_row_count} label="بند مصدر" /> : undefined}
          >
            {issuedInvoice ? (
              <Callout tone="red" icon={<Lock className="w-3.5 h-3.5" />} title="الفترة مقفلة بعد إصدار الفاتورة" right={<RefTag>PRD-INV-19</RefTag>} className="m-3">
                الفاتورة <Code>{issuedInvoice.number ?? 'صادرة'}</Code> عن الفترة <Code>{period}</Code> لا تُعدّل مباشرة. تابع التصحيح من <Link className="underline font-bold" to="/billing/credit-notes">الإشعارات الدائنة وتعديل الفواتير</Link>.
              </Callout>
            ) : previewForCurrentScope && preview.data ? (
              <>
                {blockers.length > 0 && (
                  <div data-testid="b2-blockers" className="p-3 pb-0 space-y-1.5" aria-label="عوائق الإصدار">
                    {blockers.map((blocker, index) => <Callout key={`${blocker.kind}-${index}`} tone="amber" title="يتطلب الإصدار معالجة">{blocker.message_ar}</Callout>)}
                  </div>
                )}
                <PreviewLines lines={preview.data.lines} totalRowCount={preview.data.line_row_count} />
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 p-3 border-t border-slate-200 bg-slate-50">
                  <Amount label="إجمالي العمالة" value={preview.data.subtotals.labor} />
                  <Amount label="إجمالي غير العمالة" value={preview.data.subtotals.non_labor} />
                  <Amount label="إجمالي التسويات" value={preview.data.subtotals.adjustments} />
                  <Amount label="الضريبة" value={preview.data.tax} />
                  <Amount label="الإجمالي شامل الضريبة" value={preview.data.grand_total} total />
                </div>
              </>
            ) : (
              <EmptyState icon={<Calculator className="w-5 h-5" />} title="اختر العقد والفترة ثم احتسب المعاينة" hint="تُعرض البنود مجمّعة من دون أسماء، ويظهر عدد البنود التي يتكوّن منها كل سطر." />
            )}
          </Card>

          {draftInvoice && !issuedInvoice && (
            <Callout tone="blue" title="توجد فاتورة مسوّدة لهذه الفترة">
              <span>حالة الفاتورة: {INVOICE_STATUS_LABEL_AR[draftInvoice.status]}.</span>{' '}
              {draftTemplateMismatch && <p className="mt-1 text-amber-800">قالب المسوّدة يختلف عن القالب الذي عاينته. اختر قالب المسوّدة وأعد المعاينة، أو ألغِها قبل إنشاء فاتورة جديدة.</p>}
              {canManageInvoice && draftInvoice.supersedes_invoice_id === null && <Button data-testid="b2-cancel-draft" className="mr-2" variant="danger" onClick={() => setCancelTarget(draftInvoice)}>إلغاء المسوّدة</Button>}
            </Callout>
          )}

          {issuedInvoice && (
            <Card title="طلب استبدال الفاتورة" icon={<ShieldAlert className="w-3.5 h-3.5" />} refId="R-23" dense>
              {creditNotes.isError ? (
                <Callout tone="red" title="تعذّر التحقق من طلبات الاستبدال">{arabicError(creditNotes.error)}</Callout>
              ) : creditNotes.isPending ? (
                <p className="p-3 text-xs text-slate-500">جارٍ التحقق من طلبات الاستبدال…</p>
              ) : pendingSupersede ? (
                <div className="p-3 space-y-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge tone="amber" dot>{CREDIT_NOTE_STATUS_LABEL_AR[pendingSupersede.status]}</Badge>
                    <Badge tone="slate">{CREDIT_NOTE_PURPOSE_LABEL_AR[pendingSupersede.purpose]}</Badge>
                  </div>
                  <p className="text-slate-600">ينتظر الطلب اعتماد مستخدم آخر قبل إنشاء الفاتورة البديلة.</p>
                  {ownSupersedeRequest && <p className="text-amber-700">لا يمكنك اعتماد طلب الاستبدال الذي قدّمته.</p>}
                  {canSupersede && (
                    <div className="flex gap-2">
                      <Button variant="success" disabled={ownSupersedeRequest || !me.data || decideSupersede.isPending} onClick={() => void decideSupersedeRequest('approve')}>اعتماد الطلب</Button>
                      <Button variant="danger" disabled={decideSupersede.isPending} onClick={() => void decideSupersedeRequest('reject')}>رفض الطلب</Button>
                    </div>
                  )}
                </div>
              ) : creditNotesReadable ? (
                <div className="p-3 flex items-center justify-between gap-3">
                  <p className="text-xs text-slate-600">طلب الاستبدال يمرّ باعتماد مستخدم ثانٍ.</p>
                  {canSupersede && <Button variant="secondary" onClick={() => setSupersedeOpen(true)}>طلب استبدال الفاتورة</Button>}
                </div>
              ) : <p className="p-3 text-xs text-slate-500">حالة طلبات الاستبدال غير معروفة حالياً.</p>}
            </Card>
          )}
        </div>

        <TemplatePreview template={templates.data && !templates.error ? selectedTemplate : undefined} contractCode={selectedContract ? commercialContractLabel(selectedContract, clientNames.get(selectedContract.client_id) ?? 'عقد تجاري') : undefined} />
      </div>

      {issuedNumber && <Callout tone="emerald" title="تم إصدار الفاتورة">الرقم المعتمد: <Code>{issuedNumber}</Code></Callout>}

      <Modal
        data-testid="dialog-b2-issue"
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title="تأكيد إصدار الفاتورة"
        icon={<ShieldAlert className="w-4 h-4" />}
        refId="PRD-INV-19"
        footer={<><Button onClick={() => setIssueOpen(false)}>تراجع</Button><Button data-testid="b2-confirm-issue" variant="success" icon={<Send className="w-3.5 h-3.5" />} disabled={!canIssue || !previewForCurrentScope || blockers.length > 0 || busy || draftTemplateMismatch} onClick={() => void confirmIssue()}>{busy ? 'جارٍ الإصدار…' : 'تأكيد الإصدار'}</Button></>}
      >
        <p className="text-xs text-slate-700">سيُنشأ مستند مسوّد من المعاينة ثم يُصدر بعد اجتياز العوائق.</p>
        {previewForCurrentScope && preview.data && (
          <div className="grid grid-cols-2 gap-2">
            <Amount label="الإجمالي شامل الضريبة" value={preview.data.grand_total} total />
            <Amount label="عدد بنود المصدر" value={preview.data.line_row_count} count />
          </div>
        )}
        {blockers.length > 0 && <div className="space-y-1.5">{blockers.map((blocker, index) => <Callout key={`${blocker.kind}-${index}`} tone="amber" title="لا يمكن الإصدار قبل المعالجة">{blocker.message_ar}</Callout>)}</div>}
        {actionError && <Callout tone="red" title="تعذّر الإصدار">{actionError}</Callout>}
      </Modal>

      <Modal
        data-testid="b2-cancel-dialog"
        open={!!cancelTarget}
        onClose={() => { setCancelTarget(null); setCancelReasonId('') }}
        title="إلغاء الفاتورة المسوّدة"
        icon={<X className="w-4 h-4" />}
        footer={<><Button onClick={() => setCancelTarget(null)}>تراجع</Button><Button data-testid="b2-confirm-cancel" variant="danger" disabled={!cancelReasonId || cancelInvoice.isPending} onClick={() => void submitCancel()}>تأكيد الإلغاء</Button></>}
      >
        <Field label="سبب الإلغاء" required>
          <Select data-testid="b2-cancel-reason" value={cancelReasonId} onChange={(event) => setCancelReasonId(event.target.value)}>
            <option value="">اختر السبب</option>
            {reasonRows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        {actionError && <Callout tone="red" title="تعذّر الإلغاء">{actionError}</Callout>}
      </Modal>

      <Modal
        open={supersedeOpen}
        onClose={() => setSupersedeOpen(false)}
        title="طلب استبدال الفاتورة"
        icon={<ShieldAlert className="w-4 h-4" />}
        refId="R-23"
        footer={<><Button onClick={() => setSupersedeOpen(false)}>تراجع</Button><Button variant="primary" disabled={!supersedeReasonId || requestSupersede.isPending} onClick={() => void submitSupersedeRequest()}>إرسال الطلب</Button></>}
      >
        <p className="text-xs text-slate-600">يُسجّل الطلب باسم مقدّمه، ويحتاج اعتماد مستخدم آخر.</p>
        <Field label="سبب الطلب" required>
          <Select value={supersedeReasonId} onChange={(event) => setSupersedeReasonId(event.target.value)}>
            <option value="">اختر السبب</option>
            {reasonRows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة">
          <Textarea value={supersedeNote} onChange={(event) => setSupersedeNote(event.target.value)} />
        </Field>
        {actionError && <Callout tone="red" title="تعذّر إرسال الطلب">{actionError}</Callout>}
      </Modal>
    </Page>
  )
}

function Amount({ label, value, total, count }: { label: string; value: string | number; total?: boolean; count?: boolean }) {
  return (
    <div className="rounded border border-slate-200 bg-white p-2">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="text-sm font-bold">{count ? <Num value={value} kind="int" /> : <Num value={value} kind="money" tone={total ? 'total' : 'plain'} />}</div>
    </div>
  )
}
