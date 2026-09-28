import { useState } from 'react'
import { TESTIDS } from '../../../testids'
import { AlertTriangle, Pencil, XCircle } from 'lucide-react'
import { Callout } from '../../../ui/Card'
import { Badge } from '../../../ui/Badge'
import { Num } from '../../../ui/Num'
import { Button } from '../../../ui/Button'
import { Modal } from '../../../ui/Modal'
import { Field, Input, Textarea, Select } from '../../../ui/Field'
import { Pager } from '../../../ui/Pager'
import { RowCount } from '../../../ui/DataTable'
import { useReasonCodes } from '../../../api/identity'
import { usePage } from '../../../api/query-plumbing'
import { fieldErrorsOf } from '../../../lib/api-errors'
import type { PayslipLineWire } from '../../../api/payroll'
import {
  useOverridePreview,
  useProposeOverride,
  useLineOverrides,
  useApproveOverride,
  useApplyOverride,
  useVoidOverride,
  type PayrollOverrideRow,
  type OverrideStatus,
} from '../../../api/overrides'
import { proposeOverrideSchema } from '@tajwal/contracts'
import { PAYSLIP_LINE_TYPE_AR } from './vocab'

/**
 * P-4's override feature («التجاوزات», §2.18 · BR-16 · PD-425): propose → preview
 * (`GET /overrides/preview?subject=&applied_value=` answers `money_effect` BEFORE
 * any approval) → approve (a different actor) → apply → void, all through the
 * hooks in `../../../api/overrides.ts`. `P04Payslip.tsx` renders `OverrideStrip`
 * under each slip line and opens `OverrideModal` from the page's `overrideLine`
 * state; the server's 409 `SameActor` / `PeriodClosed` envelopes surface verbatim
 * (`messageAr`).
 */

/** `override.status` (migration 0004) — a closed vocabulary, so a new member is a typecheck error. */
const OVERRIDE_STATUS_LABEL: Record<OverrideStatus, string> = {
  proposed: 'بانتظار الاعتماد',
  approved: 'معتمد — بانتظار التطبيق',
  applied: 'مُطبَّق',
  rejected: 'مرفوض',
  void: 'ملغى',
}

/** The strip's status pills (DS-41): pending amber, approved blue, applied amber, closed slate/red. */
const OVERRIDE_STATUS_TONE: Record<OverrideStatus, 'amber' | 'blue' | 'slate' | 'red'> = {
  proposed: 'amber',
  approved: 'blue',
  applied: 'amber',
  rejected: 'red',
  void: 'slate',
}

/**
 * The «التجاوزات» strip under a line (PD-425): each pending/applied override with its
 * status, proposer, applied value and money effect, and the action the status allows —
 * `proposed` → اعتماد / إلغاء, `approved` → تطبيق, `applied` → the amber «تجاوز» mark the
 * line already renders. The server's 409 `SameActor` (approve by the proposer) and
 * `PeriodClosed` (apply after close) envelopes are shown VERBATIM (`messageAr`), never
 * swallowed. Renders nothing for a line with no override.
 */
export function OverrideStrip({ line, locked }: { line: PayslipLineWire; locked?: boolean }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [statusFilter, setStatusFilter] = useState<OverrideStatus | 'all'>('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const overridesQuery = useLineOverrides(line.id, {
    status: statusFilter === 'all' ? undefined : statusFilter,
    type: typeFilter === 'all' ? undefined : typeFilter,
    page,
    limit,
  })
  const approve = useApproveOverride()
  const apply = useApplyOverride()
  const [voiding, setVoiding] = useState<PayrollOverrideRow | null>(null)
  // BR-16: `apply` is a SENSITIVE action — the server refuses it `ReasonRequired` without
  // a reason, so the strip asks for one before the button enables (the walk found the
  // bare `{}` apply answered 422).
  const [applyReason, setApplyReason] = useState('')

  const serverRows = overridesQuery.data?.rows ?? []
  // The strict override schema accepts subject/status only. The legacy type selector is
  // therefore a local projection of the subject discriminator.
  const rows = serverRows.filter((row) =>
    typeFilter === 'all' || Object.keys(row.subject_ref)[0] === typeFilter,
  )
  const totalRowCount = typeFilter === 'all' ? overridesQuery.data?.total_row_count ?? 0 : rows.length
  if (rows.length === 0 && totalRowCount === 0) return null
  const actionError = approve.error ?? apply.error

  return (
    <div data-testid={TESTIDS.p4.overrideStrip} data-row-key={line.id} className="px-3 py-1.5 bg-amber-50/70 border-b border-amber-100">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
        <div className="micro text-amber-700">التجاوزات — §2.18 · BR-16</div>
        <div className="flex items-center gap-1.5 text-[10px]">
          <label className="text-slate-500">الحالة
            <select
              data-testid={TESTIDS.p4.statusFilter}
              aria-label="تصفية حالة التجاوز"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as OverrideStatus | 'all'); resetPage() }}
              className="mr-1 rounded border border-amber-200 bg-white px-1 py-0.5"
            >
              <option value="all">الكل</option>
              <option value="proposed">بانتظار الاعتماد</option>
              <option value="approved">معتمد</option>
              <option value="applied">مطبّق</option>
              <option value="rejected">مرفوض</option>
              <option value="void">ملغى</option>
            </select>
          </label>
          <label className="text-slate-500">النوع
            <select
              data-testid={TESTIDS.p4.typeFilter}
              aria-label="تصفية نوع التجاوز"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); resetPage() }}
              className="mr-1 rounded border border-amber-200 bg-white px-1 py-0.5"
            >
              <option value="all">الكل</option>
              <option value="payslip_line">بند قسيمة</option>
              <option value="ss_assessment">ضمان اجتماعي</option>
              <option value="rest_slot">يوم راحة</option>
            </select>
          </label>
        </div>
      </div>
      {rows.map((row) => (
        <div key={row.id} data-testid={TESTIDS.p4.overrideRow} data-row-key={row.id} className="flex items-center justify-between gap-2 py-0.5">
          <div className="flex items-center gap-1.5 text-[11px] min-w-0 flex-wrap">
            <Badge tone={OVERRIDE_STATUS_TONE[row.status]}>{OVERRIDE_STATUS_LABEL[row.status]}</Badge>
            <span className="text-slate-500">المقترح</span>
            <span className="text-[10px] text-slate-600">{row.proposed_by_display_name ?? '—'}</span>
            {row.approved_by && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">المعتمد</span>
                <span className="text-[10px] text-slate-600">{row.approved_by_display_name ?? '—'}</span>
              </>
            )}
            <span className="text-slate-300">·</span>
            <span className="text-slate-500">القيمة المطبَّقة</span>
            <Num value={row.applied_value} kind="money" className="font-bold" />
            {row.money_effect && (
              <>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">الأثر</span>
                <Num value={row.money_effect} kind="money" tone={row.money_effect.startsWith('-') ? 'bad' : 'good'} />
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {row.status === 'proposed' && (
              <>
                <Button
                  data-testid={TESTIDS.p4.approveOverride}
                  variant="secondary"
                  className="!text-[10px]"
                  disabled={approve.isPending || locked}
                  onClick={() => approve.mutate({ id: row.id })}
                >
                  اعتماد
                </Button>
                <Button
                  data-testid={TESTIDS.p4.voidOverride}
                  variant="ghost"
                  className="!text-red-600 !text-[10px]"
                  disabled={locked}
                  onClick={() => setVoiding(row)}
                >
                  إلغاء
                </Button>
              </>
            )}
            {row.status === 'approved' && (
              <>
                <input
                  data-testid={TESTIDS.p4.applyReason}
                  aria-label="سبب التطبيق"
                  className="text-[10px] border border-slate-200 rounded px-1.5 py-0.5 w-40"
                  placeholder="سبب التطبيق (BR-16)…"
                  value={applyReason}
                  onChange={(e) => setApplyReason(e.target.value)}
                />
                <Button
                  data-testid={TESTIDS.p4.applyOverride}
                  variant="primary"
                  className="!text-[10px]"
                  disabled={apply.isPending || locked || applyReason.trim() === ''}
                  onClick={() => apply.mutate({ id: row.id, body: { reason: applyReason.trim() } })}
                >
                  تطبيق
                </Button>
              </>
            )}
          </div>
        </div>
      ))}
      {actionError && (
        <Callout tone="red" className="mt-1" icon={<AlertTriangle className="w-3 h-3" />} title="رُفض الإجراء — الحالة من الخادم">
          {actionError.messageAr || actionError.messageEn}
        </Callout>
      )}
      <div className="flex items-center justify-between gap-2 mt-1">
        <RowCount n={totalRowCount} label="تجاوز" />
        <Pager data-testid={TESTIDS.p4.overridePager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
      </div>
      {voiding && <VoidOverrideModal row={voiding} onClose={() => setVoiding(null)} />}
    </div>
  )
}

/** «إلغاء» — void with a mandatory reason (the reversal the ledger records, BR-16). */
export function VoidOverrideModal({ row, onClose }: { row: PayrollOverrideRow; onClose: () => void }) {
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const reasonCodes = useReasonCodes('payroll')
  const voidOverride = useVoidOverride()

  function submit() {
    if (!reasonCodeId) return
    voidOverride.mutate(
      {
        id: row.id,
        body: { reason_code_id: reasonCodeId, note: note.trim() === '' ? null : note.trim() },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Modal
      data-testid={TESTIDS.p4.voidDialog}
      open
      onClose={onClose}
      title="إلغاء تجاوز"
      icon={<XCircle className="w-4 h-4" />}
      width="max-w-md"
      refId="§2.18 · BR-16"
      footer={
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={onClose}>رجوع</Button>
          <Button data-testid={TESTIDS.p4.confirmVoid} variant="danger" onClick={submit} disabled={!reasonCodeId || voidOverride.isPending}>
            تأكيد الإلغاء
          </Button>
        </>
      }
    >
      <p className="text-[11px] text-slate-500">
        الإلغاء كتابة عكسية في سجل الاستثناءات، ويلزمه رمز سبب (§2.18).
      </p>
      <Field label="سبب الإلغاء" required>
        <Select data-testid={TESTIDS.p4.voidReason} value={reasonCodeId} onChange={(e) => setReasonCodeId(e.target.value)}>
          <option value="">اختر السبب…</option>
          {(reasonCodes.data?.rows ?? []).map((r) => (
            <option key={r.id} value={r.id}>{r.name_ar}</option>
          ))}
        </Select>
      </Field>
      {reasonCodes.isError && (
        <p className="text-[10px] text-red-600">{reasonCodes.error.messageAr || reasonCodes.error.messageEn}</p>
      )}
            <Field label="ملاحظة">
        <Textarea data-testid={TESTIDS.p4.voidNote} value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختياري" />
      </Field>
      {voidOverride.error && (
        <p className="text-[11px] text-red-600">{voidOverride.error.messageAr || voidOverride.error.messageEn}</p>
      )}
    </Modal>
  )
}

export function OverrideModal({ line, onClose }: { line: PayslipLineWire; onClose: () => void }) {
  const [appliedValue, setAppliedValue] = useState('')
  const [reasonCodeId, setReasonCodeId] = useState('')
  const [note, setNote] = useState('')
  const [schemaError, setSchemaError] = useState<string | null>(null)

  const subject = JSON.stringify({ payslip_line: line.id })
  const preview = useOverridePreview(subject, appliedValue)
  const reasonCodes = useReasonCodes('payroll')
  const propose = useProposeOverride()
  const serverFieldErrors = fieldErrorsOf(propose.error)

  function submit() {
    setSchemaError(null)
    const parsed = proposeOverrideSchema.safeParse({
      subject: { payslip_line: line.id },
      applied_value: appliedValue,
      reason_code_id: reasonCodeId,
      note: note.trim() === '' ? null : note.trim(),
    })
    if (!parsed.success) {
      setSchemaError(parsed.error.issues[0]?.message ?? 'يرجى إكمال الحقول المطلوبة')
      return
    }
    propose.mutate(parsed.data, { onSuccess: onClose })
  }

  return (
    <Modal
      data-testid={TESTIDS.p4.overrideDialog}
      open
      onClose={onClose}
      title="تجاوز يدوي على بند القسيمة"
      icon={<Pencil className="w-4 h-4" />}
      width="max-w-lg"
      refId="§2.18 · BR-16"
      footer={
        <>
          <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button
            data-testid={TESTIDS.p4.submitOverride}
            variant="primary"
            onClick={submit}
            disabled={!appliedValue || !reasonCodeId || propose.isPending}
          >
            اقتراح التجاوز
          </Button>
        </>
      }
    >
      <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">البند</span>
          <span className="font-bold text-slate-700">{PAYSLIP_LINE_TYPE_AR[line.line_type]}</span>
        </div>
        <div className="flex items-center justify-between mt-1">
          <span className="text-slate-500">القيمة المحسوبة</span>
          <Num value={line.amount} kind="money" />
        </div>
      </div>

          <Field label="القيمة المطبَّقة" required>
        <Input
          data-testid={TESTIDS.p4.appliedValue}
          numeric
          value={appliedValue}
          onChange={(e) => setAppliedValue(e.target.value)}
          placeholder="مثال: 210"
        />
      </Field>

      <div className="rounded border border-slate-200 p-2.5 space-y-1.5">
        <div className="micro">أثر التعديل قبل الاعتماد — money_effect</div>
        {!appliedValue && <p className="text-[11px] text-slate-400">أدخل قيمة لعرض أثرها على المبلغ قبل الاعتماد.</p>}
        {appliedValue && preview.isFetching && <p className="text-[11px] text-slate-400">…جارٍ حساب الأثر</p>}
        {preview.isError && <p className="text-[11px] text-red-600">{preview.error.messageAr || preview.error.messageEn}</p>}
        {preview.data && (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر السطر</span>
              <Num value={preview.data.money_effect.line_delta} kind="money" bold />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر صافي القسيمة</span>
              <Num value={preview.data.money_effect.slip_net_delta} kind="money" />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">أثر صافي التسوية</span>
              <Num value={preview.data.money_effect.settlement_net_payable_delta} kind="money" />
            </div>
          </>
        )}
      </div>

          <Field label="سبب التجاوز" required>
        <Select data-testid={TESTIDS.p4.overrideReason} value={reasonCodeId} onChange={(e) => setReasonCodeId(e.target.value)}>
          <option value="">اختر السبب…</option>
          {(reasonCodes.data?.rows ?? []).map((r) => (
            <option key={r.id} value={r.id}>{r.name_ar}</option>
          ))}
        </Select>
      </Field>
      {reasonCodes.isError && (
        <p className="text-[10px] text-red-600">{reasonCodes.error.messageAr || reasonCodes.error.messageEn}</p>
      )}

              <Field label="ملاحظة">
        <Textarea data-testid={TESTIDS.p4.overrideNote} value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختياري" />
      </Field>

      {schemaError && <p className="text-[11px] text-red-600">{schemaError}</p>}
      {propose.isError && !serverFieldErrors.length && (
        <p className="text-[11px] text-red-600">{propose.error.messageAr || propose.error.messageEn}</p>
      )}
      {serverFieldErrors.length > 0 && (
        <ul className="text-[11px] text-red-600 space-y-0.5">
          {serverFieldErrors.map((f) => (
            <li key={f.path}>{f.message_ar ?? f.message_en ?? f.path}</li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
