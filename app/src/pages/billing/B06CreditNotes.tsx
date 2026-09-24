import { useMemo, useState } from 'react'
import { FileMinus2, GitCompareArrows, Plus, ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  CORRECTION_CAUSE_LABEL_AR,
  CORRECTION_POLICY_LABEL_AR,
  CORRECTION_STATUS_LABEL_AR,
  CREDIT_NOTE_PURPOSE_LABEL_AR,
  CREDIT_NOTE_STATUS_LABEL_AR,
  HOUR_CLASS_LABEL_AR,
  INVOICE_STATUS_LABEL_AR,
} from '@tajwal/contracts'
import type { BillingCorrectionRow, BillingLineRow, CreditNoteRow, InvoiceRow } from '@tajwal/contracts'
import { useMe } from '../../api/auth'
import {
  useBillingCorrections,
  useChooseBillingCorrection,
  useCreateCreditNote,
  useCreditNotes,
  useTransitionCreditNote,
} from '../../api/billing-corrections'
import { ApiError } from '../../api/client'
import { useBillingLines } from '../../api/billing-lines'
import { useInvoiceSourceLines, useInvoices } from '../../api/invoices'
import { useReasonCodes } from '../../api/identity'
import { usePersonNames } from '../../api/name-resolvers'
import { truncatedOf } from '../../api/query-plumbing'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Callout, Card } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Field, Select, Textarea } from '../../ui/Field'
import { EmptyState, Page } from '../../ui/Page'
import { Modal } from '../../ui/Modal'
import { Code, Num } from '../../ui/Num'
import type { ScreenDef } from '../../nav/screens'

const EMPTY_CREDIT_NOTES: CreditNoteRow[] = []
const EMPTY_INVOICES: InvoiceRow[] = []
const EMPTY_CORRECTIONS: BillingCorrectionRow[] = []
const EMPTY_LINES: BillingLineRow[] = []

function arabicError(error: unknown): string {
  if (error instanceof ApiError && error.messageAr) return error.messageAr
  return 'تعذّر إتمام الطلب. حاول مرة أخرى.'
}

function sourceOf(
  correction: BillingCorrectionRow,
  linesById: Map<string, BillingLineRow>,
  linesByAttendanceId: Map<string, BillingLineRow>,
  namesByPersonId: Map<string, string>,
) {
  const source = correction.source_ref
  const attendanceId = source.attendance_record_id
  const billingLineId = source.billing_line_id
  const line = (typeof attendanceId === 'string' ? linesByAttendanceId.get(attendanceId) : undefined)
    ?? (typeof billingLineId === 'string' ? linesById.get(billingLineId) : undefined)
    ?? linesById.get(correction.original_billing_line_id)
  if (!line) return <>تفاصيل البند غير متاحة — <Code>{correction.period_of_work}</Code></>
  const person = line.person_id ? namesByPersonId.get(line.person_id) ?? 'موظف' : 'بند غير عمالي'
  const day = line.entry_date ?? line.period_of_work
  return <>{person} — <Code>{day}</Code> — {HOUR_CLASS_LABEL_AR[line.hour_class]}</>
}

function targetOf(
  correction: BillingCorrectionRow,
  notesById: Map<string, CreditNoteRow>,
  invoicesById: Map<string, InvoiceRow>,
) {
  if (correction.target_credit_note_id) {
    const note = notesById.get(correction.target_credit_note_id)
    if (!note) return 'إشعار دائن غير ظاهر في القائمة'
    const invoice = invoicesById.get(note.invoice_id)
    const label = note.number ?? (note.status === 'draft' ? 'مسودة' : CREDIT_NOTE_STATUS_LABEL_AR[note.status])
    return <>إشعار دائن <Code>{label}</Code>{invoice ? ` — ${invoice.period}` : ''}</>
  }
  if (correction.target_invoice_id) {
    const invoice = invoicesById.get(correction.target_invoice_id)
    return invoice ? <>فاتورة تسوية <Code>{invoiceLabel(invoice)}</Code></> : 'فاتورة تسوية غير ظاهرة في القائمة'
  }
  if (correction.status === 'awaiting_choice') return 'لم يُحدّد بعد'
  if (correction.policy_applied === 'next_period_adjustment') return 'بانتظار فاتورة الفترة التالية'
  return 'لا توجد وثيقة مرتبطة'
}

function invoiceLabel(invoice: InvoiceRow) {
  const label = invoice.number ?? (invoice.status === 'draft' ? 'مسودة' : INVOICE_STATUS_LABEL_AR[invoice.status])
  return `${label} — ${invoice.period}`
}

function creditNoteLabel(note: CreditNoteRow) {
  return note.number ?? CREDIT_NOTE_STATUS_LABEL_AR[note.status]
}

export default function B06CreditNotes({ screen }: { screen: ScreenDef }) {
  const [selectedNoteId, setSelectedNoteId] = useState('')
  const [wizardOpen, setWizardOpen] = useState(false)
  const [invoiceId, setInvoiceId] = useState('')
  const [billingLineId, setBillingLineId] = useState('')
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [noteText, setNoteText] = useState('')
  const [voidTarget, setVoidTarget] = useState<CreditNoteRow | null>(null)
  const [actionError, setActionError] = useState('')

  const me = useMe()
  const corrections = useBillingCorrections()
  const creditNotes = useCreditNotes()
  const invoices = useInvoices({ page: 1, limit: 500 })
  const billingLineRead = useBillingLines({ page: 1, limit: 500 })
  const reasonCodes = useReasonCodes('billing')
  const sourceLines = useInvoiceSourceLines(invoiceId || undefined)
  const chooseCorrection = useChooseBillingCorrection()
  const createCreditNote = useCreateCreditNote()
  const transitionCreditNote = useTransitionCreditNote()

  const permissions = useMemo(() => new Set(me.data?.permissions ?? []), [me.data?.permissions])
  const correctionRows = corrections.data?.rows ?? EMPTY_CORRECTIONS
  const noteRows = creditNotes.data?.rows ?? EMPTY_CREDIT_NOTES
  const invoiceRows = invoices.data?.rows ?? EMPTY_INVOICES
  const issuedInvoices = useMemo(() => invoiceRows.filter((invoice) => invoice.status === 'issued'), [invoiceRows])
  const billingLineRows = billingLineRead.data?.rows ?? EMPTY_LINES
  const wizardLineRows = sourceLines.data?.rows ?? EMPTY_LINES
  const linesById = useMemo(() => new Map(billingLineRows.map((line) => [line.id, line])), [billingLineRows])
  const linesByAttendanceId = useMemo(
    () => new Map(billingLineRows.flatMap((line) => line.attendance_record_id ? [[line.attendance_record_id, line] as const] : [])),
    [billingLineRows],
  )
  const correctionSourceLines = useMemo(() => correctionRows.map((correction) => {
    const attendanceId = correction.source_ref.attendance_record_id
    const billingLineId = correction.source_ref.billing_line_id
    return (typeof attendanceId === 'string' ? linesByAttendanceId.get(attendanceId) : undefined)
      ?? (typeof billingLineId === 'string' ? linesById.get(billingLineId) : undefined)
      ?? linesById.get(correction.original_billing_line_id)
  }).filter((line): line is BillingLineRow => line !== undefined), [correctionRows, linesByAttendanceId, linesById])
  const personIds = useMemo(() => [...new Set(
    [...correctionSourceLines, ...wizardLineRows]
      .map((line) => line.person_id)
      .filter((id): id is string => id !== null),
  )].sort(), [correctionSourceLines, wizardLineRows])
  const personNames = usePersonNames(personIds)
  const reasonRows = reasonCodes.data?.rows ?? []
  const notesById = useMemo(() => new Map(noteRows.map((note) => [note.id, note])), [noteRows])
  const invoicesById = useMemo(() => new Map(invoiceRows.map((invoice) => [invoice.id, invoice])), [invoiceRows])
  const selectedNote = noteRows.find((note) => note.id === selectedNoteId)
  const selectedInvoice = issuedInvoices.find((invoice) => invoice.id === invoiceId)
  const eligibleLines = wizardLineRows.filter((line) =>
    line.invoice_id === invoiceId
      && line.status === 'invoiced'
      && line.adjusts_billing_line_id === null
      && line.unit_rate !== null
      && line.amount !== null,
  )
  const selectedLine = eligibleLines.find((line) => line.id === billingLineId)
  const sourceLinesTruncated = truncatedOf(sourceLines.data)

  const choosePolicy = async (id: string, policy: 'credit_note' | 'next_period_adjustment') => {
    if (!permissions.has('billing.correction.choose')) return
    setActionError('')
    try {
      await chooseCorrection.mutateAsync({ id, body: { policy } })
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const runCreditNoteTransition = async (note: CreditNoteRow, action: 'approve' | 'issue') => {
    if (note.purpose === 'supersede') return
    if (!permissions.has('billing.credit_note.approve')) return
    if (action === 'approve' && (!me.data?.user.id || note.prepared_by === me.data.user.id)) return
    setActionError('')
    try {
      await transitionCreditNote.mutateAsync({ id: note.id, action, body: {} })
      setSelectedNoteId(note.id)
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const confirmVoid = async () => {
    if (!voidTarget || voidTarget.purpose === 'supersede' || !permissions.has('billing.credit_note.manage')) return
    setActionError('')
    try {
      await transitionCreditNote.mutateAsync({ id: voidTarget.id, action: 'void', body: {} })
      setVoidTarget(null)
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const openWizard = () => {
    setInvoiceId('')
    setBillingLineId('')
    setReasonCodeId('')
    setNoteText('')
    setActionError('')
    setWizardOpen(true)
  }

  const submitWizard = async () => {
    if (!permissions.has('billing.credit_note.manage') || !selectedInvoice || !selectedLine || !reasonCodeId) return
    setActionError('')
    try {
      const created = await createCreditNote.mutateAsync({
        invoiceId: selectedInvoice.id,
        body: {
          lines: [{ billing_line_id: selectedLine.id }],
          reason_code_id: reasonCodeId,
          note: noteText.trim() || null,
        },
      })
      setSelectedNoteId(created.credit_note.id)
      setWizardOpen(false)
    } catch (error) {
      setActionError(arabicError(error))
    }
  }

  const canCreate = permissions.has('billing.credit_note.manage')
  const canApprove = permissions.has('billing.credit_note.approve')
  const canManage = permissions.has('billing.credit_note.manage')
  const canChooseCorrection = permissions.has('billing.correction.choose')
  const sessionUserId = me.data?.user.id

  const correctionCols: Col<BillingCorrectionRow>[] = [
    {
      key: 'cause',
      header: 'سبب التصحيح',
      render: (correction) => <Badge tone="purple">{CORRECTION_CAUSE_LABEL_AR[correction.cause]}</Badge>,
    },
    {
      key: 'source',
      header: 'المصدر',
      render: (correction) => sourceOf(correction, linesById, linesByAttendanceId, personNames.byId),
    },
    { key: 'period', header: 'فترة العمل', render: (correction) => <Code>{correction.period_of_work}</Code> },
    {
      key: 'policy',
      header: 'طريقة المعالجة',
      render: (correction) => CORRECTION_POLICY_LABEL_AR[correction.policy_applied],
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (correction) => <Badge tone={correction.status === 'awaiting_choice' ? 'amber' : 'slate'}>{CORRECTION_STATUS_LABEL_AR[correction.status]}</Badge>,
    },
    { key: 'target', header: 'الوثيقة الناتجة', render: (correction) => targetOf(correction, notesById, invoicesById) },
    {
      key: 'route',
      header: 'اختيار المعالجة',
      render: (correction) => correction.policy_applied === 'client_choice' && correction.status === 'awaiting_choice' ? canChooseCorrection ? (
        <div className="flex flex-wrap gap-1.5">
          <Button variant="primary" disabled={chooseCorrection.isPending} onClick={() => void choosePolicy(correction.id, 'credit_note')}>إشعار دائن</Button>
          <Button disabled={chooseCorrection.isPending} onClick={() => void choosePolicy(correction.id, 'next_period_adjustment')}>تسوية الفترة التالية</Button>
        </div>
      ) : (
        <span className="text-slate-500">لا تملك صلاحية اختيار المعالجة</span>
      ) : '—',
    },
  ]

  const sourceLineCols: Col<BillingLineRow>[] = [
    {
      key: 'person_day_class',
      header: 'الشخص / اليوم / الصنف',
      render: (line) => <span>{line.person_id ? personNames.byId.get(line.person_id) ?? 'موظف' : 'بند غير عمالي'} — <Code>{line.entry_date ?? line.period_of_work}</Code> — {HOUR_CLASS_LABEL_AR[line.hour_class]}</span>,
    },
    { key: 'amount', header: 'المبلغ الأصلي', numeric: true, render: (line) => <Num value={line.amount ?? '0'} kind="money" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<FileMinus2 className="w-4 h-4" />}
      actions={<Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openWizard} disabled={!canCreate}>بدء تصحيح جديد</Button>}
    >
      <Callout className="shrink-0" tone="red" icon={<ShieldAlert className="w-3.5 h-3.5" />} title="لا تعديل مباشر على فاتورة صادرة" right={<Badge tone="slate">PRD-INV-19</Badge>}>
        أي تصحيح لفاتورة صادرة يُسجّل في مستند مستقل، وتبقى الفاتورة الأصلية كما صدرت.
      </Callout>

      {actionError && <Callout tone="red" title="تعذّر تنفيذ الإجراء">{actionError}</Callout>}
      {corrections.error && <Callout tone="red" title="تعذّر تحميل التصحيحات">{arabicError(corrections.error)}</Callout>}
      {creditNotes.error && <Callout tone="red" title="تعذّر تحميل الإشعارات الدائنة">{arabicError(creditNotes.error)}</Callout>}
      {billingLineRead.error && <Callout tone="amber" title="تعذّر تحميل تفاصيل مصادر التصحيح">تظهر بيانات المصدر المتاحة فقط.</Callout>}

      <Card
        className="shrink-0"
        title="التصحيحات بعد إصدار الفاتورة"
        icon={<GitCompareArrows className="w-3.5 h-3.5" />}
        refId="§2.7"
        dense
        footer={corrections.data ? <RowCount n={corrections.data.total_row_count} label="تصحيح" /> : undefined}
      >
        {truncatedOf(billingLineRead.data) && <Callout tone="amber" title="بعض تفاصيل مصادر التصحيح غير معروضة">وصلت قائمة البنود إلى حد العرض؛ قد لا تظهر تفاصيل كل مصدر.</Callout>}
        {correctionRows.length > 0 ? (
          <DataTable cols={correctionCols} rows={correctionRows} rowKey={(correction) => correction.id} dense />
        ) : (
          <EmptyState title={corrections.isPending ? 'جارٍ تحميل التصحيحات…' : 'لا توجد تصحيحات في القائمة'} />
        )}
      </Card>

      <Card
        className="shrink-0"
        title="الإشعارات الدائنة"
        icon={<FileMinus2 className="w-3.5 h-3.5" />}
        refId="PRD-INV-19"
        dense
        footer={creditNotes.data ? <RowCount n={creditNotes.data.total_row_count} label="إشعار دائن" /> : undefined}
      >
        {noteRows.length > 0 ? (
          <div className="w-full overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-right text-[10px] text-slate-600">
                  <th className="px-2 py-2">الإشعار</th>
                  <th className="px-2 py-2">الفاتورة المصدر</th>
                  <th className="px-2 py-2">الغرض</th>
                  <th className="px-2 py-2">الحالة</th>
                  <th className="px-2 py-2 text-left">الإجمالي</th>
                  <th className="px-2 py-2">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {noteRows.map((note) => {
                  const invoice = invoicesById.get(note.invoice_id)
                  const isOwnDraft = note.prepared_by === sessionUserId
                  const approvalStatus = note.status === 'draft' || note.status === 'pending_second_approval'
                  const isSupersede = note.purpose === 'supersede'
                  const canApproveThis = !isSupersede && canApprove && !!sessionUserId && !isOwnDraft && approvalStatus
                  const ownApprovalBlocked = !isSupersede && canApprove && !!sessionUserId && isOwnDraft && approvalStatus
                  const canIssueThis = !isSupersede && canApprove && note.status === 'approved'
                  const canVoidThis = !isSupersede && canManage && (note.status === 'draft' || note.status === 'pending_second_approval' || note.status === 'approved')
                  return (
                    <tr
                      key={note.id}
                      data-id={note.id}
                      onClick={() => setSelectedNoteId(note.id)}
                      className={selectedNoteId === note.id ? 'border-b border-slate-100 bg-blue-50' : 'border-b border-slate-100 hover:bg-slate-50'}
                    >
                      <td className="px-2 py-2"><Code>{creditNoteLabel(note)}</Code></td>
                      <td className="px-2 py-2">{invoice ? <Code>{invoiceLabel(invoice)}</Code> : 'فاتورة غير متاحة'}</td>
                      <td className="px-2 py-2"><Badge tone="slate">{CREDIT_NOTE_PURPOSE_LABEL_AR[note.purpose]}</Badge></td>
                      <td className="px-2 py-2"><Badge tone={note.status === 'issued' ? 'emerald' : 'amber'}>{CREDIT_NOTE_STATUS_LABEL_AR[note.status]}</Badge></td>
                      <td className="px-2 py-2 text-left"><Num value={note.grand_total} kind="money" bold /></td>
                      <td className="px-2 py-2" onClick={(event) => event.stopPropagation()}>
                        {isSupersede ? (
                          <Link className="text-blue-700 underline" to="/billing/invoice-builder">يُعتمد من شاشة الفاتورة (استبدال)</Link>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canApproveThis && <Button variant="success" disabled={transitionCreditNote.isPending} onClick={() => void runCreditNoteTransition(note, 'approve')}>اعتماد</Button>}
                            {ownApprovalBlocked && (
                              <span className="inline-flex items-center gap-1.5">
                                <Button variant="success" disabled>اعتماد</Button>
                                <span className="text-[10px] text-amber-700">يعتمده مستخدم غير مُعِدّه</span>
                              </span>
                            )}
                            {canIssueThis && <Button variant="primary" disabled={transitionCreditNote.isPending} onClick={() => void runCreditNoteTransition(note, 'issue')}>إصدار</Button>}
                            {canVoidThis && <Button variant="danger" disabled={transitionCreditNote.isPending} onClick={() => setVoidTarget(note)}>إلغاء</Button>}
                            {!canApproveThis && !canIssueThis && !canVoidThis && !ownApprovalBlocked && <span className="text-slate-400">—</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={creditNotes.isPending ? 'جارٍ تحميل الإشعارات…' : 'لا توجد إشعارات دائنة'} />
        )}
      </Card>

      {selectedNote && (
        <Card title="تفاصيل الإشعار المحدد" icon={<FileMinus2 className="w-3.5 h-3.5" />} dense>
          <div className="p-3 grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
            <div><span className="text-slate-500">الفاتورة المصدر</span><div className="font-bold">{invoicesById.get(selectedNote.invoice_id) ? <Code>{invoiceLabel(invoicesById.get(selectedNote.invoice_id)!)}</Code> : 'فاتورة غير متاحة'}</div></div>
            <div><span className="text-slate-500">أعدّه</span><div className="font-bold">{selectedNote.prepared_by === sessionUserId ? 'أنت' : 'مستخدم آخر'}</div></div>
            <div><span className="text-slate-500">الغرض</span><div className="font-bold">{CREDIT_NOTE_PURPOSE_LABEL_AR[selectedNote.purpose]}</div></div>
            <div><span className="text-slate-500">الحالة</span><div><Badge tone="slate">{CREDIT_NOTE_STATUS_LABEL_AR[selectedNote.status]}</Badge></div></div>
            <div><span className="text-slate-500">الإجمالي</span><div><Num value={selectedNote.grand_total} kind="money" bold /></div></div>
          </div>
        </Card>
      )}

      <Modal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        title="إنشاء إشعار دائن من بند فاتورة صادرة"
        icon={<Plus className="w-4 h-4" />}
        refId="PRD-INV-19"
        width="max-w-4xl"
        footer={<><Button onClick={() => setWizardOpen(false)}>تراجع</Button><Button variant="primary" disabled={!selectedInvoice || !selectedLine || !reasonCodeId || createCreditNote.isPending} onClick={() => void submitWizard()}>{createCreditNote.isPending ? 'جارٍ الإنشاء…' : 'إنشاء الإشعار'}</Button></>}
      >
        <Field label="الفاتورة الصادرة" required>
          <Select value={invoiceId} onChange={(event) => { setInvoiceId(event.target.value); setBillingLineId('') }}>
            <option value="">اختر فاتورة</option>
            {issuedInvoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoiceLabel(invoice)}</option>)}
          </Select>
        </Field>
        {selectedInvoice && (
          <Field label="البند المصدر" required hint="اختر بنداً واحداً؛ ينشئ النظام مقابله سطر تعديل مرتبطاً بالفاتورة.">
            {sourceLinesTruncated && <Callout tone="amber" title="قائمة البنود غير مكتملة">بلغت القائمة حد العرض؛ قد توجد بنود أخرى في هذه الفاتورة.</Callout>}
            {eligibleLines.length > 0 ? (
              <DataTable
                cols={sourceLineCols}
                rows={eligibleLines}
                rowKey={(line) => line.id}
                selectedKey={billingLineId}
                onRowClick={(line) => setBillingLineId(line.id)}
                dense
              />
            ) : (
              <EmptyState title={sourceLines.isPending ? 'جارٍ تحميل البنود…' : 'لا توجد بنود مؤهلة في هذه الفاتورة'} />
            )}
          </Field>
        )}
        <Field label="رمز السبب" required>
          <Select value={reasonCodeId} onChange={(event) => setReasonCodeId(event.target.value)}>
            <option value="">اختر السبب</option>
            {reasonRows.map((reason) => <option key={reason.id} value={reason.id}>{reason.name_ar}</option>)}
          </Select>
        </Field>
        <Field label="ملاحظة">
          <Textarea value={noteText} onChange={(event) => setNoteText(event.target.value)} />
        </Field>
        {actionError && <Callout tone="red" title="تعذّر إنشاء الإشعار">{actionError}</Callout>}
      </Modal>

      <Modal
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        title="تأكيد إلغاء الإشعار الدائن"
        icon={<ShieldAlert className="w-4 h-4" />}
        footer={<><Button onClick={() => setVoidTarget(null)}>تراجع</Button><Button variant="danger" disabled={transitionCreditNote.isPending} onClick={() => void confirmVoid()}>تأكيد الإلغاء</Button></>}
      >
        <p className="text-xs text-slate-600">سيُلغى الإشعار وتُسجّل حالته في سجل التصحيحات.</p>
        {voidTarget && <div className="text-xs">الإشعار: <Code>{creditNoteLabel(voidTarget)}</Code></div>}
        {actionError && <Callout tone="red" title="تعذّر الإلغاء">{actionError}</Callout>}
      </Modal>
    </Page>
  )
}
